// Plain text from the admin: a blank line starts a paragraph, lines starting with "- " make a list.
export function PolicyText({ text }: { text: string }) {
  return text.split(/\n\s*\n/).map((block, index) => {
    const lines = block.trim().split("\n");
    return lines.every((line) => line.startsWith("- ")) ? (
      <ul key={index}>
        {lines.map((line) => <li key={line}>{line.slice(2)}</li>)}
      </ul>
    ) : (
      <p key={index}>{block.trim()}</p>
    );
  });
}
