import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeSeen } from "../src/lib/notice-cookie.ts";
import {
  DEFAULT_PRIVACY_POLICY, PRIVACY_SECTIONS, PrivacyPolicyError, formatPolicyDate, mergeStoredPrivacy, parsePrivacyInput,
} from "../src/lib/privacy-policy.ts";

const sections = Object.fromEntries(PRIVACY_SECTIONS.map(({ id }) => [id, `Text for ${id}.`]));

test("saved policy text is used, and damaged parts fall back to the built-in text", () => {
  assert.equal(mergeStoredPrivacy(undefined), DEFAULT_PRIVACY_POLICY);
  const policy = mergeStoredPrivacy({ version: 4, updatedOn: "2027-01-05", notice: "Hello", sections: { ...sections, why: " " } });
  assert.equal(policy.version, 4);
  assert.equal(policy.sections.collect, "Text for collect.");
  assert.equal(policy.sections.why, DEFAULT_PRIVACY_POLICY.sections.why);
  assert.equal(mergeStoredPrivacy({ version: "4", updatedOn: "soon" }).version, DEFAULT_PRIVACY_POLICY.version);
  assert.equal(formatPolicyDate("2027-01-05"), "5 January 2027");
});

test("the built-in policy has no unconfirmed notes", () => {
  assert.doesNotThrow(() => parsePrivacyInput(DEFAULT_PRIVACY_POLICY));
});

test("the policy cannot be saved with empty, oversized or unconfirmed text", () => {
  const input = { notice: "Notice", sections };
  assert.deepEqual(parsePrivacyInput(input), { notice: "Notice", sections, important: false });
  assert.equal(parsePrivacyInput({ ...input, important: true }).important, true);
  for (const bad of [
    null,
    { notice: "Notice" },
    { ...input, notice: "" },
    { ...input, notice: "x".repeat(301) },
    { ...input, sections: { ...sections, rights: "" } },
    { ...input, sections: { ...sections, rights: "x".repeat(5001) } },
    { ...input, sections: { ...sections, rights: "Within [to confirm: days]" } },
  ]) {
    assert.throws(() => parsePrivacyInput(bad), PrivacyPolicyError);
  }
});

test("the cookie notice returns only when the policy version changes", () => {
  assert.equal(noticeSeen(undefined, 1), false);
  assert.equal(noticeSeen("1.2026-12-17T10:00:00.000Z", 1), true);
  assert.equal(noticeSeen("1.2026-12-17T10:00:00.000Z", 2), false);
  assert.equal(noticeSeen("12.2026-12-17T10:00:00.000Z", 1), false);
});
