import { getCinemaIdentityById, getCinemaPath } from "@kartiseret/contracts/cinema-identities";
import type { ReactNode } from "react";
import { Link } from "react-router";

export function CinemaRouteLink({
  cinemaId,
  className,
  children,
}: {
  cinemaId: string;
  className?: string;
  children: ReactNode;
}) {
  const identity = getCinemaIdentityById(cinemaId);
  return identity ? (
    <Link className={className} to={getCinemaPath(identity)}>
      {children}
    </Link>
  ) : (
    <span className={className}>{children}</span>
  );
}
