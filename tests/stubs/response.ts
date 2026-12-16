/**
 * A `Response` stub that is complete enough for the code under test.
 *
 * Stubbing `fetch` with `{ ok: true }` alone looks harmless but is not: the
 * real callers read the body (`resp.text()`, `resp.json()`) and the headers
 * (`resp.headers.get(...)`). A stub without those makes the code under test
 * throw inside a catch block, and the failure shows up in the test output as
 * if it were a real backend problem — which sends the next reader looking
 * for a bug that is not there.
 *
 * @param overrides The parts of the response a test cares about.
 * @returns A `Response`-shaped object for `fetch` to resolve with.
 */
export function createStubResponse(overrides: Partial<Response> = {}): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => '',
    json: async () => ({}),
    headers: { get: () => null },
    ...overrides,
  } as unknown as Response;
}
