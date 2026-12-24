import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  formatFullDate,
  getBackfillDates,
  getChallengePhase,
  getChallengeWeek,
  getIsoWeekday,
  getWeekBounds,
  isDateEditable,
  isDeloadWeek,
  isPracticeDate
} from "../js/domain/dates.js";

describe("dates domain module", () => {
  it("identifies pre-launch countdown correctly on Dec 24, 2026", () => {
    const info = getChallengePhase("2026-12-24");
    assert.equal(info.phase, "prelaunch");
    assert.equal(info.daysUntilStart, 8);
    assert.equal(info.dayNumber, 0);
    assert.equal(isPracticeDate("2026-12-24"), true);
    assert.equal(isPracticeDate("2027-01-01"), false);
  });

  it("identifies Jan 1, 2027 as Friday, Day 1/365, Week 1", () => {
    const info = getChallengePhase("2027-01-01");
    assert.equal(info.phase, "active");
    assert.equal(info.dayNumber, 1);
    assert.equal(info.totalDays, 365);
    assert.equal(info.challengeWeek, 1);
    assert.equal(getIsoWeekday("2027-01-01"), 5); // Friday!
    assert.equal(formatFullDate("2027-01-01"), "FRIDAY, JANUARY 1, 2027");
  });

  it("identifies Dec 31, 2027 as Day 365 and 2028-01-01 as archive", () => {
    const end = getChallengePhase("2027-12-31");
    assert.equal(end.phase, "active");
    assert.equal(end.dayNumber, 365);

    const after = getChallengePhase("2028-01-01");
    assert.equal(after.phase, "archive");
    assert.equal(after.dayNumber, 365);
  });

  it("computes week bounds Mon..Sun accurately", () => {
    const bounds = getWeekBounds("2027-01-01");
    assert.equal(bounds.start, "2026-12-28");
    assert.equal(bounds.end, "2027-01-03");
    assert.equal(bounds.dates.length, 7);
    assert.equal(addDays("2027-01-01", 2), "2027-01-03");
  });

  it("enforces 7-day backfill window boundaries", () => {
    const dates = getBackfillDates("2027-01-10", 7);
    assert.deepEqual(dates, [
      "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07",
      "2027-01-08", "2027-01-09", "2027-01-10"
    ]);
    assert.equal(isDateEditable("2027-01-10", "2027-01-10"), true);
    assert.equal(isDateEditable("2027-01-04", "2027-01-10"), true);
    assert.equal(isDateEditable("2027-01-03", "2027-01-10"), false);
    assert.equal(isDateEditable("2027-01-11", "2027-01-10"), false);
  });

  it("detects optional 4th-week deloads", () => {
    assert.equal(getChallengeWeek("2027-01-22"), 4);
    assert.equal(isDeloadWeek(4, true), true);
    assert.equal(isDeloadWeek(4, false), false);
    assert.equal(isDeloadWeek(3, true), false);
    assert.equal(isDeloadWeek(0, true), false);
  });
});
