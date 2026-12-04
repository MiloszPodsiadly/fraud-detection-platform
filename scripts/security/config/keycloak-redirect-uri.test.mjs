import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const realmPath = new URL("../../../deployment/keycloak/realm-fraud-detection.json", import.meta.url);
const realm = JSON.parse(fs.readFileSync(realmPath, "utf8"));
const analystConsole = realm.clients.find((client) => client.clientId === "analyst-console-ui");

test("Keycloak allows the exact BFF callback and origin for the 127.0.0.1 local UI alias", () => {
  assert.ok(analystConsole, "analyst-console-ui Keycloak client must exist");
  assert.ok(analystConsole.redirectUris.includes("http://127.0.0.1:4173/login/oauth2/code/keycloak"));
  assert.ok(analystConsole.webOrigins.includes("http://127.0.0.1:4173"));
  assert.ok(analystConsole.redirectUris.every((uri) => !uri.includes("*")), "redirect URIs must remain exact");
});
