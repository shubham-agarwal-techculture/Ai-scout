"use client";

import { useEffect, useState } from "react";
import { ResearchCard } from "@/components/ResearchCard";
import type { ItemView } from "@/components/types";

export default function SavedPage() {
  const [items, setItems] = useState<ItemView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/items", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { items: ItemView[] }) => setItems(d.items))
      .catch(() => setError("Saved items could not load."));
  }, []);

  const unsave = async (item: ItemView) => {
    const res = await fetch(`/api/items/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "seen" }),
    });
    if (res.ok) setItems((prev) => (prev ?? []).filter((i) => i.id !== item.id));
    else setError("That change did not save.");
  };

  const dismiss = async (item: ItemView) => {
    const res = await fetch(`/api/items/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "dismissed" }),
    });
    if (res.ok) setItems((prev) => (prev ?? []).filter((i) => i.id !== item.id));
    else setError("That change did not save.");
  };

  return (
    <main className="page">
      <h1 className="page-title">Saved</h1>
      <p className="lede">Papers you chose to keep. Unsaving keeps a paper in the feed. Dismissing removes it for good, and it is never shown again.</p>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {items === null && !error ? <p className="muted">Loading…</p> : null}
      {items?.length === 0 ? (
        <section className="notice">
          <h2>Nothing saved yet</h2>
          <p>Use Save on any card in the feed. Saved items stay here.</p>
        </section>
      ) : null}
      {items?.map((item) => (
        <ResearchCard key={item.id} item={item} onSave={unsave} onDismiss={dismiss} />
      ))}
    </main>
  );
}
