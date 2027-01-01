export function PlayerAgeConfirmation() {
  return (
    <label className="my-2 flex items-start gap-2 text-sm text-gray-700">
      <input type="checkbox" required name="playerAgeConfirmed" value="yes" className="mt-1" />
      I confirm this player is at least 13. For younger players, invite a parent or guardian instead.
    </label>
  );
}
