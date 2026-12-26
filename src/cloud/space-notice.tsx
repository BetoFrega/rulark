// RULARK-050: what Rulark Cloud says before a person creates a space.
export function SpaceNotice() {
  return (
    <p>
      Your Rules are encrypted in our database, hosted by Neon, and only members of this space can open them in Rulark. We don't read them unless you ask us for help. Like most online services, Rulark is not end-to-end encrypted:
      whoever runs it could technically get access. If a client doesn't allow that, <a href="https://github.com/BetoFrega/rulark#run-your-own-rulark">run your own Rulark</a>.
    </p>
  );
}
