import { getDb } from "@/lib/db";
import * as repo from "@/lib/repo";
import { routineView } from "@/lib/present";
import { RoutinesClient } from "./RoutinesClient";

export const dynamic = "force-dynamic";

export default function RoutinesPage() {
  const db = getDb();
  const routines = repo.listRoutines(db).map((r) => routineView(r, repo.listRuns(db, 10, r.id)));
  return <RoutinesClient initial={routines} />;
}
