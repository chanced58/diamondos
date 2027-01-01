/** Open separately so a family can read without losing a partly filled form. */
export function LegalLinks() {
  return (
    <span className="inline-flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm underline">
      <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
      <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Use</a>
    </span>
  );
}
