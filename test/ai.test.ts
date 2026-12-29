import assert from "node:assert/strict";
import { test } from "node:test";
import { credit, getAi } from "../src/worker/ai.ts";
import { putSecret } from "../src/worker/secrets.ts";

test("a key saved by version 0.1.0 still means Claude", async () => {
  let saved = "";
  const statement = { bind: (...v: string[]) => (v.length === 2 && (saved = v[1]!), statement), run: async () => ({}), first: async () => saved };
  const env = { SETUP_KEY: "a-long-setup-key", DB: { prepare: () => statement } } as unknown as Env;
  await putSecret(env, "ai", "sk-old");
  const ai = (await getAi(env))!;
  assert.deepEqual([ai.service, ai.key, credit(ai).by], ["anthropic", "sk-old", "Claude"]);
});
