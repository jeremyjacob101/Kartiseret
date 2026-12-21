// Times earlier than 01:05 are stored under the preceding cinema date.
const rollover = [
  ["late", "2026-12-31", "23:59"],
  ["carry", "2026-12-31", "00:49"],
  ["last", "2026-12-31", "01:04"],
  ["first", "2027-01-01", "01:05"],
];
const spring = [
  ["old", "2026-03-27", "01:44"],
  ["new", "2026-03-27", "03:00"],
];
const autumn = [
  ["repeat", "2026-10-25", "01:05"],
  ["later", "2026-10-25", "01:59"],
];
export const clockCases: {
  instant: string;
  screenings: string[][];
  date: string;
  ids: string[];
}[] = [
  {
    instant: "2026-12-31T21:59:59Z",
    screenings: rollover,
    date: "2026-12-31",
    ids: ["late", "carry", "last", "first"],
  },
  {
    instant: "2026-12-31T22:00:00Z",
    screenings: rollover,
    date: "2026-12-31",
    ids: ["carry", "last", "first"],
  },
  {
    instant: "2026-12-31T23:04:59Z",
    screenings: rollover,
    date: "2026-12-31",
    ids: ["carry", "last", "first"],
  },
  {
    instant: "2026-12-31T23:05:00Z",
    screenings: rollover,
    date: "2027-01-01",
    ids: ["last", "first"],
  },
  {
    instant: "2026-12-31T23:20:59Z",
    screenings: rollover,
    date: "2027-01-01",
    ids: ["first"],
  },
  {
    instant: "2026-12-31T23:21:00Z",
    screenings: rollover,
    date: "2027-01-01",
    ids: [],
  },
  {
    instant: "2026-03-26T23:59:59Z",
    screenings: spring,
    date: "2026-03-27",
    ids: ["old", "new"],
  },
  {
    instant: "2026-03-27T00:00:00Z",
    screenings: spring,
    date: "2026-03-27",
    ids: ["new"],
  },
  {
    instant: "2026-10-24T22:59:59Z",
    screenings: autumn,
    date: "2026-10-25",
    ids: ["later"],
  },
  {
    instant: "2026-10-24T23:00:00Z",
    screenings: autumn,
    date: "2026-10-24",
    ids: ["repeat", "later"],
  },
  {
    instant: "2026-10-24T23:05:00Z",
    screenings: autumn,
    date: "2026-10-25",
    ids: ["repeat", "later"],
  },
];
