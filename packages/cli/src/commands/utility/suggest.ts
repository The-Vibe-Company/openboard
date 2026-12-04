/** A small edit-distance search so an unrelated name never becomes a suggestion. */
export function closest(value: string, choices: Iterable<string>): string | undefined {
  let best: string | undefined;
  let distance = Math.min(3, Math.max(2, Math.floor(value.length / 3))) + 1;
  for (const choice of choices) {
    if (Math.abs(choice.length - value.length) >= distance) continue;
    let row = Array.from({ length: choice.length + 1 }, (_, index) => index);
    for (const [index, letter] of value.toLowerCase().split("").entries()) {
      const previous = row;
      row = [index + 1];
      for (let at = 0; at < choice.length; at++) {
        row.push(
          Math.min(
            (row[at] ?? 0) + 1,
            (previous[at + 1] ?? 0) + 1,
            (previous[at] ?? 0) + Number(letter !== choice[at]?.toLowerCase()),
          ),
        );
      }
    }
    const score = row[choice.length] ?? Infinity;
    if (score < distance) {
      distance = score;
      best = choice;
    }
  }
  return best;
}
