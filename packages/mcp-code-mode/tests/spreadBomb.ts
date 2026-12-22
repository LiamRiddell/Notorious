/**
 * The security reviewer's re-check proof of concept for the checker (poc 11 of H3): 24 lines of
 * plain values, each spreading 16 values that are one of two objects, so a type check builds 65,536
 * object types a line and, in an unbounded checker, grew past 4.8 GB. It has no type syntax, so
 * only bounding the semantic check stops it (ADR-0452, ADR-0626).
 */
export function spreadBomb(): string {
  const lines = ["const c = Math.random() > 0.5;"];
  for (let statement = 0; statement < 24; statement += 1) {
    const parts = Array.from(
      { length: 16 },
      (_, index) => `...(c ? { a${index}: ${statement} } : { b${index}: ${statement} })`,
    );
    lines.push(`const o${statement} = { ${parts.join(", ")} };`);
  }
  lines.push("return 1;");
  return lines.join("\n");
}
