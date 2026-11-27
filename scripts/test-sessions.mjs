import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const baseUrl = process.env.TEST_BASE_URL
  ?? (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : null);
if (!baseUrl) throw new Error("Set TEST_BASE_URL to the running app URL.");

function request(path, options = {}) {
  return fetch(new URL(path, baseUrl), {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
}

test("saved sessions are shared without login and support validated CRUD", async () => {
  const uniqueName = `API verification ${randomUUID()}`;
  const data = {
    sessionId: randomUUID(),
    savedAt: new Date().toISOString(),
    sessionName: uniqueName,
    mtPalletRows: [{ id: "mt", edi: "TEST-MT", palletWeight: "100", itemQty: "20", totalPallets: 2 }],
    kckPalletRows: [],
    mtRows: [],
    kckRows: [],
    miscRows: [],
    noteRows: [{ id: "note", text: "Temporary API verification" }],
  };
  let id;
  try {
    const invalid = await request("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ name: "", data: {} }),
    });
    assert.equal(invalid.status, 400);

    const created = await request("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ name: uniqueName, data }),
    });
    assert.equal(created.status, 201);
    const session = await created.json();
    id = session.id;
    assert.match(id, /^[0-9a-f-]{36}$/i);
    assert.deepEqual(session.data, data);
    assert.ok(session.createdAt);
    assert.ok(session.updatedAt);

    // An independent request sends no authentication or session cookies.
    const secondVisitor = await request("/api/sessions");
    assert.equal(secondVisitor.status, 200);
    assert.ok((await secondVisitor.json()).some((item) => item.id === id));

    const updatedName = `${uniqueName} updated`;
    const updatedData = { ...data, sessionName: updatedName };
    const updated = await request(`/api/sessions/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name: updatedName, data: updatedData }),
    });
    assert.equal(updated.status, 200);
    const changed = await updated.json();
    assert.equal(changed.name, updatedName);
    assert.equal(changed.createdAt, session.createdAt);
    assert.ok(new Date(changed.updatedAt) >= new Date(session.updatedAt));
    assert.deepEqual(changed.data, updatedData);

    const invalidUpdate = await request(`/api/sessions/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name: updatedName, data: { ...data, mtPalletRows: "invalid" } }),
    });
    assert.equal(invalidUpdate.status, 400);
    const afterInvalidUpdate = await (await request("/api/sessions")).json();
    assert.deepEqual(afterInvalidUpdate.find((item) => item.id === id).data, updatedData);

    assert.equal((await request("/api/sessions/not-a-uuid", { method: "DELETE" })).status, 400);
    const deleted = await request(`/api/sessions/${id}`, { method: "DELETE" });
    assert.equal(deleted.status, 204);
    assert.ok(!(await (await request("/api/sessions")).json()).some((item) => item.id === id));
    assert.equal((await request(`/api/sessions/${id}`, { method: "DELETE" })).status, 404);
    assert.equal((await request(`/api/sessions/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name: uniqueName, data }),
    })).status, 404);
    id = undefined;
  } finally {
    if (id) await request(`/api/sessions/${id}`, { method: "DELETE" });
  }
});
