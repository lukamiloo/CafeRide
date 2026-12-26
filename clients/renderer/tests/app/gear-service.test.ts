// Main-process GearService tests: typed result objects that never throw across
// the bridge, UUID generation, validation/sanitization, retire/default/remove
// semantics, viewer account scoping and the unavailable-store fallback.
import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { GearService } from "../../../desktop/electron/gear-service";
import { openLocalActivityStore } from "../../../desktop/electron/local-store";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const tempDirs: string[] = [];
const services: GearService[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-gear-service-"));
  tempDirs.push(dir);
  return dir;
}

function makeService(dbPath: string): GearService {
  const service = new GearService(dbPath);
  services.push(service);
  return service;
}

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe("GearService local CRUD over IPC-shaped results", () => {
  it("lists, creates (generating a UUID), edits, sets default and removes gear", () => {
    const service = makeService(path.join(tempDir(), "gear.db"));
    expect(service.list()).toEqual({ ok: true, gear: [] });

    const created = service.save({
      name: "  Gravel Bike ",
      kind: "bike",
      brand: " Canyon ",
      model: " Grail ",
      color: "#4FD1C5",
      isDefault: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const bike = created.gear;
    expect(bike).toMatchObject({
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: true,
      retiredAt: null,
      userId: null,
      origin: "local",
      uploadState: "pending",
    });
    expect(bike.id).toMatch(/^[0-9a-f-]{36}$/);

    const shoes = service.save({ name: "Race Shoes", kind: "shoes" });
    expect(shoes).toMatchObject({ ok: true, gear: { name: "Race Shoes", kind: "shoes", isDefault: false } });
    if (!shoes.ok) return;

    // Editing keeps the client UUID and can flip default/retired.
    const edited = service.save({
      id: shoes.gear.id,
      name: "Race Shoes v2",
      kind: "shoes",
      brand: null,
      model: null,
      color: "#fb7185",
      isDefault: true,
      retired: false,
    });
    expect(edited).toMatchObject({
      ok: true,
      gear: { id: shoes.gear.id, name: "Race Shoes v2", color: "#fb7185", isDefault: true },
    });
    let listed = service.list();
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.gear.find((g) => g.id === bike.id)?.isDefault).toBe(false);
      expect(listed.gear.find((g) => g.id === shoes.gear.id)?.isDefault).toBe(true);
    }

    // setDefault switches the single default.
    expect(service.setDefault(bike.id)).toMatchObject({ ok: true, gear: { id: bike.id, isDefault: true } });
    expect(service.setDefault(bike.id)).toMatchObject({ ok: true, gear: { id: bike.id, isDefault: true } });

    // Retire via save (retired wins over isDefault) and reactivate.
    const retired = service.save({
      id: bike.id,
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: true,
      retired: true,
    });
    expect(retired).toMatchObject({ ok: true, gear: { id: bike.id, retiredAt: expect.any(String), isDefault: false } });
    if (retired.ok) {
      // Retiring the default promoted the other active gear.
      const afterRetire = service.list();
      if (afterRetire.ok) {
        expect(afterRetire.gear.find((g) => g.id === shoes.gear.id)?.isDefault).toBe(true);
      }
      // Saving again without changing retired keeps the original timestamp.
      const again = service.save({ id: bike.id, name: "Gravel Bike", retired: true, isDefault: false });
      expect(again).toMatchObject({ ok: true, gear: { retiredAt: retired.gear.retiredAt } });
    }
    expect(service.setDefault(bike.id)).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: "Retired gear can't be the default." },
    });

    // Remove: hidden from list immediately; default moves on.
    expect(service.remove(bike.id)).toEqual({ ok: true, id: bike.id });
    listed = service.list();
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.gear.map((g) => g.id)).toEqual([shoes.gear.id]);
    expect(service.remove(bike.id)).toEqual({
      ok: false,
      error: { code: "not_found", message: "Gear not found." },
    });
  });

  it("returns typed errors instead of throwing for invalid payloads, ids and payload shapes", () => {
    const service = makeService(path.join(tempDir(), "gear.db"));
    service.save({ name: "Bike" });
    const invalid: unknown[] = [
      null,
      "bike",
      [],
      { name: "" },
      { name: "x".repeat(81) },
      { name: "Bike", kind: "spaceship" },
      { name: "Bike", kind: 42 },
      { name: "Bike", brand: 5 },
      { name: "Bike", model: "m".repeat(61) },
      { name: "Bike", color: "orange" },
      { name: "Bike", color: 123 },
      { name: "Bike", retired: "yes" },
      { name: "Bike", isDefault: "yes" },
      { id: "not-a-uuid", name: "Bike" },
    ];
    for (const payload of invalid) {
      const result = service.save(payload);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("invalid_input");
    }
    // Unknown extra fields are ignored; a caller-supplied id that doesn't
    // exist in the viewer's scope is reported as not found (no upsert-by-id).
    expect(service.save({ name: "Bike", extra: "ignored" })).toMatchObject({ ok: true, gear: { name: "Bike" } });
    expect(service.save({ id: randomUUID(), name: "Missing" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(service.setDefault("nope")).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.setDefault(undefined)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.setDefault(randomUUID())).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(service.remove(123)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.remove(randomUUID())).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("degrades safely when the database path cannot be opened", () => {
    const dir = tempDir();
    const bogus = path.join(dir, "not-a-db");
    writeFileSync(bogus, "this is not sqlite");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = makeService(bogus);
    expect(service.list()).toEqual({
      ok: false,
      error: { code: "unavailable", message: "Gear storage is unavailable." },
    });
    expect(service.save({ name: "Bike" })).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(service.setDefault(randomUUID())).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(service.remove(randomUUID())).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe("GearService viewer account scoping", () => {
  it("keeps guest gear separate and prevents another account from reading or mutating it", () => {
    const dbPath = path.join(tempDir(), "scope.db");
    const service = makeService(dbPath);

    // Signed out: guest gear only.
    const guest = service.save({ name: "Guest Bike", isDefault: true });
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;

    // Signed in as A: guest gear is hidden until the next sign-in claims it.
    service.setViewer(USER_A);
    expect(service.list()).toEqual({ ok: true, gear: [] });
    expect(service.save({ id: guest.gear.id, name: "Hijack" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(service.setDefault(guest.gear.id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(service.remove(guest.gear.id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    const aBike = service.save({ name: "A Bike", isDefault: true });
    expect(aBike.ok).toBe(true);
    if (!aBike.ok) return;

    // Guest gear claimed for A via the sync service is then visible to A.
    const store = openLocalActivityStore(dbPath);
    try {
      expect(store.claimGuestGearForUser(USER_A)).toEqual([guest.gear.id]);
    } finally {
      store.close();
    }
    const aList = service.list();
    expect(aList.ok).toBe(true);
    if (aList.ok) {
      expect(aList.gear.map((g) => g.id).sort()).toEqual([guest.gear.id, aBike.gear.id].sort());
      // A already had a default: the claimed guest default was demoted.
      expect(aList.gear.find((g) => g.id === guest.gear.id)?.isDefault).toBe(false);
      expect(aList.gear.find((g) => g.id === aBike.gear.id)?.isDefault).toBe(true);
    }

    // Account B sees nothing of A's and cannot mutate it.
    service.setViewer(USER_B);
    expect(service.list()).toEqual({ ok: true, gear: [] });
    expect(service.save({ id: aBike.gear.id, name: "Stolen" })).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(service.setDefault(aBike.gear.id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(service.remove(aBike.gear.id)).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(service.save({ name: "B Bike", isDefault: true })).toMatchObject({ ok: true, gear: { userId: USER_B } });

    // Back to A: B's gear is invisible, A's is intact. Signed out again shows
    // only guest gear (none left).
    service.setViewer(USER_A);
    const back = service.list();
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.gear.every((g) => g.userId === USER_A)).toBe(true);
      expect(back.gear.find((g) => g.id === aBike.gear.id)?.name).toBe("A Bike");
    }
    service.setViewer(null);
    expect(service.list()).toEqual({ ok: true, gear: [] });
  });
});
