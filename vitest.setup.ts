import "@testing-library/jest-dom/vitest";

// apiUrl requires it; tests that need it unset stub it themselves.
process.env.NEXT_PUBLIC_API_URL = "http://localhost:4000";
