import { afterEach, describe, expect, it, vi } from "vitest";
import {
  askChat,
  buildHistory,
  createSseParser,
  NOT_COVERED,
  parseRetryAfter,
  UNAVAILABLE,
  type ChatEvent,
} from "./chat";

const stream = `event: sources
data: [{"n":1,"id":1,"title":"T","url":"https://e.test/1","type":"read","source":"devto"}]

event: delta
data: {"text":"Hi [1]"}

event: done
data: {}

`;

describe("createSseParser", () => {
  it("parses whole events", () => {
    const events = createSseParser().push(stream);
    expect(events.map((e) => e.type)).toEqual(["sources", "delta", "done"]);
    expect(events[1]).toEqual({ type: "delta", text: "Hi [1]" });
  });

  it("parses events split across chunks at every position", () => {
    for (let i = 1; i < stream.length; i++) {
      const p = createSseParser();
      const events = [
        ...p.push(stream.slice(0, i)),
        ...p.push(stream.slice(i)),
      ];
      expect(events.map((e) => e.type)).toEqual(["sources", "delta", "done"]);
    }
  });

  it("handles CRLF and error events, ignores unknown ones", () => {
    const events = createSseParser().push(
      'event: ping\r\ndata: {}\r\n\r\nevent: error\r\ndata: {"message":"x"}\r\n\r\n',
    );
    expect(events).toEqual([{ type: "error" }]);
  });
});

describe("askChat", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  const collect = async (q: string) => {
    const out: ChatEvent[] = [];
    for await (const e of askChat(q)) out.push(e);
    return out;
  };

  it("streams events from the response body", async () => {
    window.localStorage.setItem(
      "pfs.topics",
      JSON.stringify(["react", "rust"]),
    );
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(stream.slice(0, 40)));
        c.enqueue(enc.encode(stream.slice(40)));
        c.close();
      },
    });
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(body));
    vi.stubGlobal("fetch", fetchMock);
    const events = await collect("q");
    expect(events.map((e) => e.type)).toEqual(["sources", "delta", "done"]);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/chat$/);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      question: "q",
      topics: ["react", "rust"],
      history: [],
    });
  });

  it("yields error on network failure and non-ok status", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect(await collect("q")).toEqual([{ type: "error" }]);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("x", { status: 500 })),
    );
    expect(await collect("q")).toEqual([{ type: "error" }]);
  });

  it("reports a 429 as rate-limited with its Retry-After seconds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"statusCode":429}', {
          status: 429,
          headers: { "Retry-After": "42" },
        }),
      ),
    );
    expect(await collect("q")).toEqual([
      { type: "rateLimited", retryAfter: 42 },
    ]);
  });

  it("defaults a 429 without Retry-After to 60 seconds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 429 })),
    );
    expect(await collect("q")).toEqual([
      { type: "rateLimited", retryAfter: 60 },
    ]);
  });
});

describe("parseRetryAfter", () => {
  it("reads whole seconds", () => {
    expect(parseRetryAfter("7")).toBe(7);
    expect(parseRetryAfter(" 0 ")).toBe(0);
  });

  it("falls back to 60 when missing or not a number", () => {
    for (const h of [
      null,
      "",
      "soon",
      "-5",
      "1.5",
      "Wed, 21 Oct 2026 07:28:00 GMT",
    ])
      expect(parseRetryAfter(h)).toBe(60);
  });
});

describe("buildHistory", () => {
  const done = (n: number) => ({
    question: `q${n}`,
    answer: `a${n}`,
    status: "done" as const,
  });

  it("keeps the last 6 pairs, oldest first, as user/assistant messages", () => {
    const history = buildHistory([1, 2, 3, 4, 5, 6, 7, 8].map(done));
    expect(history).toHaveLength(12);
    expect(history[0]).toEqual({ role: "user", content: "q3" });
    expect(history[1]).toEqual({ role: "assistant", content: "a3" });
    expect(history[11]).toEqual({ role: "assistant", content: "a8" });
  });

  it("sends errored and not-covered turns as they were shown", () => {
    expect(
      buildHistory([
        { question: "x", answer: "partial", status: "error" },
        { question: "y", answer: NOT_COVERED, status: "done" },
      ]).map((m) => m.content),
    ).toEqual(["x", UNAVAILABLE, "y", NOT_COVERED]);
  });

  it("leaves rate-limited turns out", () => {
    expect(
      buildHistory([
        done(1),
        { question: "limited", answer: "", status: "rateLimited" },
        done(2),
      ]).map((m) => m.content),
    ).toEqual(["q1", "a1", "q2", "a2"]);
  });

  it("is empty without turns", () => {
    expect(buildHistory([])).toEqual([]);
  });
});

describe("askChat history", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the given history", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null));
    vi.stubGlobal("fetch", fetchMock);
    const history = [{ role: "user" as const, content: "q" }];
    for await (const e of askChat("next", history)) void e;
    expect(
      JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).history,
    ).toEqual(history);
  });
});
