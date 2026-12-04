import assert from "node:assert/strict";
import test from "node:test";
import { InvalidCronError, nextCronRun, parseCron } from "../packages/core/src/scheduler/cron.ts";

const at = (iso: string) => Date.parse(iso);
const next = (expr: string, from: string) => new Date(nextCronRun(expr, at(from))!).toISOString();

test("cron finds the next matching minute in UTC", () => {
  assert.equal(next("* * * * *", "2026-12-03T10:00:30Z"), "2026-12-03T10:01:00.000Z");
  assert.equal(next("*/15 * * * *", "2026-12-03T10:00:00Z"), "2026-12-03T10:15:00.000Z");
  assert.equal(next("30 9 * * *", "2026-12-03T10:00:00Z"), "2026-12-04T09:30:00.000Z");
  assert.equal(next("0 0 1 * *", "2026-12-03T10:00:00Z"), "2027-01-01T00:00:00.000Z");
  assert.equal(next("0 12 * * mon-fri", "2026-12-04T13:00:00Z"), "2026-12-07T12:00:00.000Z"); // Friday afternoon -> Monday
  assert.equal(next("0 0 29 2 *", "2026-12-03T00:00:00Z"), "2028-02-29T00:00:00.000Z"); // next leap day
  assert.equal(next("5,35 8-10 * * *", "2026-12-03T08:36:00Z"), "2026-12-03T09:05:00.000Z");
});

test("cron is strictly after the reference time", () => {
  assert.equal(next("0 10 * * *", "2026-12-03T10:00:00Z"), "2026-12-04T10:00:00.000Z");
});

test("aliases, Sunday as 0 or 7, and day-of-month OR day-of-week", () => {
  assert.equal(next("@daily", "2026-12-03T10:00:00Z"), "2026-12-04T00:00:00.000Z");
  assert.equal(next("@weekly", "2026-12-03T10:00:00Z"), "2026-12-06T00:00:00.000Z"); // Sunday
  assert.equal(next("0 0 * * 7", "2026-12-03T10:00:00Z"), "2026-12-06T00:00:00.000Z");
  assert.equal(next("0 0 * * 5-7", "2026-12-03T10:00:00Z"), "2026-12-04T00:00:00.000Z"); // Fri, Sat, Sun
  assert.equal(next("0 0 * * 6-7", "2026-12-05T10:00:00Z"), "2026-12-06T00:00:00.000Z");
  // When both day fields are restricted, either may match: the 5th or any Monday.
  assert.equal(next("0 0 5 * 1", "2026-12-03T10:00:00Z"), "2026-12-05T00:00:00.000Z");
  assert.equal(next("0 0 5 * 1", "2026-12-05T10:00:00Z"), "2026-12-07T00:00:00.000Z");
});

test("impossible schedules return null and bad expressions are rejected", () => {
  assert.equal(nextCronRun("0 0 31 2 *", at("2026-12-03T00:00:00Z")), null);
  for (const bad of ["", "* * * *", "* * * * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "* * * 13 *", "*/0 * * * *", "a b c d e", "1-2-3 * * * *", "5-1 * * * *", "1//2 * * * *", "?"]) {
    assert.throws(() => parseCron(bad), InvalidCronError, `should reject ${JSON.stringify(bad)}`);
  }
});

test("the older cron helper export still works", async () => {
  const { isValidCronExpression } = await import("../packages/core/src/scheduler/cron.ts");
  assert.equal(isValidCronExpression("0 * * * *"), true);
  assert.equal(isValidCronExpression("nonsense"), false);
});
