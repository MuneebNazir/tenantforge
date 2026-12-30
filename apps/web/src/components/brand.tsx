export function Brand() {
  return (
    <span className="flex items-center gap-2 text-sm font-semibold tracking-tight">
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden>
        <rect width="32" height="32" rx="7" className="fill-primary" />
        <path
          d="M8 11h16M16 11v12"
          className="stroke-primary-foreground"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </svg>
      TenantForge
    </span>
  );
}
