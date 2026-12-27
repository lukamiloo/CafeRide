import { describe, expect, it } from "vitest";
import { createSupabaseStravaClient } from "../../../desktop/electron/strava-client";

class FakeSupabase {
  calls: unknown[] = [];
  connections: { data?: unknown; error?: unknown } = { data: [], error: null };
  links: { data?: unknown; error?: unknown } = { data: [], error: null };
  invokeResult: { data?: unknown; error?: unknown } = { data: { ok: true }, error: null };
  invokeThrows: unknown = null;

  rpc(fn: string) {
    this.calls.push({ rpc: fn });
    return Promise.resolve(this.connections);
  }

  from(table: string) {
    this.calls.push({ from: table });
    return {
      select: (columns: string) => {
        this.calls.push({ select: columns });
        return {
          eq: (column: string, value: string) => {
            this.calls.push({ eq: [column, value] });
            return {
              eq: (nextColumn: string, nextValue: string) => {
                this.calls.push({ eq: [nextColumn, nextValue] });
                return Promise.resolve(this.links);
              },
            };
          },
        };
      },
    };
  }

  functions = {
    invoke: (name: string, options: { body?: unknown }) => {
      this.calls.push({ invoke: name, body: options.body });
      if (this.invokeThrows) throw this.invokeThrows;
      return Promise.resolve(this.invokeResult);
    },
  };
}

describe("Supabase Strava client adapter", () => {
  it("reads connection metadata via RPC and own links via RLS-scoped select", async () => {
    const source = new FakeSupabase();
    const client = createSupabaseStravaClient(source);
    source.connections = { data: [{ provider: "strava" }], error: null };
    source.links = { data: [{ activity_id: "a" }], error: null };
    await expect(client.listConnections()).resolves.toEqual({
      data: [{ provider: "strava" }],
      error: null,
    });
    await expect(
      client.listActivityLinks("11111111-1111-4111-8111-111111111111"),
    ).resolves.toEqual({ data: [{ activity_id: "a" }], error: null });
    expect(source.calls).toEqual([
      { rpc: "list_external_connections" },
      { from: "external_activity_links" },
      { select: "*" },
      { eq: ["provider", "strava"] },
      {
        eq: ["user_id", "11111111-1111-4111-8111-111111111111"],
      },
    ]);
  });

  it("invokes Edge Functions with the exact name/body and wraps thrown errors without logs", async () => {
    const source = new FakeSupabase();
    const client = createSupabaseStravaClient(source);
    source.invokeResult = { data: { ok: true, status: "uploaded" }, error: null };
    await expect(
      client.invokeFunction("strava-upload", { activityId: "id" }),
    ).resolves.toEqual({ data: { ok: true, status: "uploaded" }, error: null });
    expect(source.calls).toContainEqual({ invoke: "strava-upload", body: { activityId: "id" } });

    const thrown = new Error("network down");
    source.invokeThrows = thrown;
    await expect(client.invokeFunction("strava-connect", { code: "c", redirectUri: "u" })).resolves.toEqual({
      data: null,
      error: thrown,
    });
    expect(client).not.toHaveProperty("access_token");
    expect(client).not.toHaveProperty("refresh_token");
  });
});
