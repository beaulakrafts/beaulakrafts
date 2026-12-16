import { randomInt } from "node:crypto";

// Easy to read out over the phone: no 0/O, 1/I/L or U. Random rather than
// counted, so it does not reveal how many orders the shop has had.
const CHARACTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

export function createOrderNumber() {
  return `BK-${Array.from({ length: 6 }, () => CHARACTERS[randomInt(CHARACTERS.length)]).join("")}`;
}
