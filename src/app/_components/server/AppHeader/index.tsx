import { SiteHeader, type NavLink } from "@/app/_components/ui/page";
import { auth } from "@/server/auth";
import { signInPath } from "@/server/auth/devLoginGate";

/** The site header with links for whoever is looking: host or guest. */
export async function AppHeader({
  extra = [],
  home = false,
}: {
  extra?: NavLink[];
  home?: boolean;
}) {
  const session = await auth();
  const gameLinks: NavLink[] = session
    ? [
        { href: "/dashboard", label: "My games" },
        { href: "/join", label: "Join" },
      ]
    : [
        { href: "/join", label: "Join" },
        { href: signInPath("/dashboard"), label: "Sign in" },
      ];
  const links = [
    ...extra,
    ...(home ? [] : gameLinks),
    { href: "/help", label: "Help" },
  ];
  if (session) links.push({ href: "/api/auth/signout", label: "Sign out" });
  return (
    <SiteHeader
      links={links}
      note={
        session?.user?.name ? `Signed in as ${session.user.name}` : undefined
      }
    />
  );
}
