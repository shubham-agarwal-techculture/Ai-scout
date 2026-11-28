"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Feed" },
  { href: "/saved", label: "Saved" },
  { href: "/routines", label: "Routines" },
  { href: "/coverage", label: "Coverage" },
];

export function Nav() {
  const path = usePathname();
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="brand">
          AI Research Scout
        </Link>
        <nav aria-label="Main">
          <ul style={{ display: "flex", gap: 18, listStyle: "none", margin: 0, padding: 0 }}>
            {LINKS.map((l) => {
              const current = l.href === "/" ? path === "/" : path?.startsWith(l.href);
              return (
                <li key={l.href}>
                  <Link className="nav-link" href={l.href} aria-current={current ? "page" : undefined}>
                    {l.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}
