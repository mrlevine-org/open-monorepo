import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPhotos, heldNote, isClear, verdictFrom, visionGuard } from "../src/photo-guard.ts";

test("only a clear no to both questions passes a photo; anything else holds it", () => {
  assert.deepEqual(verdictFrom('{"face": false, "name": false}'), { ok: true });
  assert.deepEqual(verdictFrom('Sure! {"face": false, "name": false} Hope that helps.'), { ok: true }, "prose around the JSON is fine");
  assert.deepEqual(verdictFrom('{"face": true, "name": false}'), { held: "face" });
  assert.deepEqual(verdictFrom('{"face": false, "name": true}'), { held: "name" });
  assert.deepEqual(verdictFrom('{"face": true, "name": true}'), { held: "face" });
  for (const unsure of ["", "No faces here.", '{"face": "no", "name": false}', '{"face": false}', "{not json}", '{"face": null, "name": null}']) {
    assert.deepEqual(verdictFrom(unsure), { held: "unsure" }, unsure);
  }
});

test("the vision model sees the photo and the rules, and its answer becomes the verdict", async () => {
  let input: any;
  const guard = visionGuard({ run: async (_model, given) => ((input = given), { response: '{"face": false, "name": false}' }) });
  assert.deepEqual(await guard(new Uint8Array([1, 2, 3]), "png"), { ok: true });
  assert.match(input.messages[0].content, /If you are not sure whether someone could be recognized, answer true\./);
  assert.equal(input.messages[1].content[1].image_url.url, "data:image/png;base64,AQID");
});

test("checking a request's photos holds the one whose check fails, and keys verdicts by file name", async () => {
  const photo = (kind: "jpg" | "png") => ({ kind, bytes: new Uint8Array([0]) });
  let n = 0;
  const checks = await checkPhotos(async () => {
    if (++n === 2) throw new Error("timeout");
    return { ok: true };
  }, [photo("jpg"), photo("png")]);
  assert.deepEqual({ ...checks }, { "1.jpg": { ok: true }, "2.png": { held: "unsure" } });
  assert.ok(isClear(checks["1.jpg"]));
  assert.ok(!isClear(checks["2.png"]));
  assert.ok(!isClear(undefined), "no verdict is not clear");
  assert.equal(heldNote(2, checks["2.png"]), "Photo 2 couldn't be checked, so heyyy left it out of your change.");
});
