import assert from "node:assert/strict";
import { test } from "node:test";
import { formatExample, highestSequence, inBatches, nextFree, parseSeed, seedWarning, sequenceIn, toAutonumberColumns } from "../src/shared/dataverse/autonumber";

const label = (Label: string) => ({ UserLocalizedLabel: { Label } });

test("only columns with a sequence number in their format are listed, sorted by table", () => {
  const cols = toAutonumberColumns([
    {
      LogicalName: "x_zoo",
      EntitySetName: "x_zoos",
      DisplayName: label("Zoo"),
      Attributes: [{ LogicalName: "x_no", DisplayName: { UserLocalizedLabel: null }, AutoNumberFormat: "Z-{SEQNUM:4}" }],
    },
    {
      LogicalName: "x_award",
      EntitySetName: "x_awards",
      DisplayName: label("Award"),
      Attributes: [
        { LogicalName: "x_number", DisplayName: label("Award number"), AutoNumberFormat: "AWD-{SEQNUM:5}" },
        { LogicalName: "x_code", AutoNumberFormat: "{RANDSTRING:6}" },
        { LogicalName: "x_name", AutoNumberFormat: "" },
        { LogicalName: "x_other", AutoNumberFormat: null },
      ],
    },
    { LogicalName: "x_hidden", EntitySetName: null, Attributes: [{ LogicalName: "x_n", AutoNumberFormat: "{SEQNUM:4}" }] },
  ]);
  assert.deepEqual(cols.map((c) => [c.key, c.tableName, c.columnName]), [
    ["x_award.x_number", "Award", "Award number"],
    ["x_zoo.x_no", "Zoo", "x_no"],
  ]);
});

test("a format shows what a number will look like", () => {
  assert.equal(formatExample("AWD-{SEQNUM:5}", 1000), "AWD-01000");
  assert.equal(formatExample("AWD-{SEQNUM:3}", 12345), "AWD-12345");
  assert.equal(formatExample("C-{SEQNUM:4}-{RANDSTRING:3}-{DATETIMEUTC:yyyyMM}", 7), "C-0007-???-yyyyMM");
});

test("the sequence number is read back out of a value", () => {
  assert.equal(sequenceIn("AWD-{SEQNUM:5}", "AWD-01046"), 1046);
  assert.equal(sequenceIn("AWD-{SEQNUM:5}", "OLD-01046"), null);
  assert.equal(sequenceIn("A.{SEQNUM:4}", "AX1000"), null);
  // Digits next to the sequence belong to the random part or the date.
  assert.equal(sequenceIn("Q-{SEQNUM:4}{RANDSTRING:3}", "Q-1000123"), 1000);
  assert.equal(sequenceIn("{SEQNUM:4}{DATETIMEUTC:yyyyMMdd}", "100020261222"), 1000);
  // A date whose printed length varies can't be told apart from the number.
  assert.equal(sequenceIn("{SEQNUM:4}{DATETIMEUTC:d MMMM}", "10003 May"), null);
});

test("the highest number is compared as a number, skipping values from another format", () => {
  assert.equal(highestSequence("N-{SEQNUM:1}", ["N-9", "N-10", "X-99", null, 5]), 10);
  assert.equal(highestSequence("N-{SEQNUM:1}", ["X-99"]), null);
});

test("typed seeds: blank means no change, anything but whole numbers is refused", () => {
  assert.equal(parseSeed("  "), undefined);
  assert.equal(parseSeed("0"), 0);
  assert.equal(parseSeed("1 000"), 1000);
  assert.equal(parseSeed("10,000"), 10000);
  for (const bad of ["-1", "1.5", "1e3", "abc", "99999999999999999999"]) assert.equal(parseSeed(bad), null, bad);
});

test("a seed that may repeat numbers is warned about", () => {
  const r = { seed: 1000, highest: 1046 };
  assert.match(seedWarning(r, 1000)!, /up to 1\u202f046/); // same seed, but rows have moved past it
  assert.match(seedWarning(r, 1046)!, /repeat/);
  assert.equal(seedWarning(r, 1047), null);
  assert.match(seedWarning({ seed: 5000, highest: 1046 }, 2000)!, /Lower than the current seed/);
  assert.equal(seedWarning({ seed: 1000, highest: "none" }, 1000), null);
  assert.match(seedWarning({ seed: 1000, highest: "unknown" }, 2000)!, /couldn't check/);
});

test("the next free number is past both the rows and the seed", () => {
  assert.equal(nextFree({ seed: 1000, highest: 1046 }), 1047);
  assert.equal(nextFree({ seed: 5000, highest: 1046 }), 5000);
  assert.equal(nextFree({ seed: 1000, highest: "none" }), 1000);
  assert.equal(nextFree({ seed: 1000, highest: "unknown" }), null);
});

test("batches cover every item and never run more than asked at once", async () => {
  const seen: number[] = [];
  let now = 0;
  let most = 0;
  await inBatches([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 1));
    now--;
    seen.push(n);
  });
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(most, 3);
});
