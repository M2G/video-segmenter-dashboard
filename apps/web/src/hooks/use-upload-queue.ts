import { useEffect, useRef, useState } from "react";
import {
  type Item,
  fetchJobStatus,
  isAbortError,
  isFinal,
  isMp4,
  sendFile,
  type JobStatus,
} from "@/lib/jobs";

// Nombre d'envois simultanés : les vidéos sont lourdes, on évite de saturer la connexion
const UPLOAD_CONCURRENCY = 3;
const POLL_INTERVAL_MS = 2000;

const sameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

export const useUploadQueue = () => {
  const [items, setItems] = useState<Item[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const nextId = useRef(1);

  // Annule les envois en cours quand l'écran est quitté. Le contrôleur est créé dans l'effet
  // (et non au premier rendu) : le mode strict monte, démonte puis remonte le composant.
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [lifetime]);

  // Ne change l'état que si une valeur change vraiment (la progression envoie beaucoup d'évènements)
  const patch = (id: number, changes: Partial<Item>) =>
    setItems((current) => {
      let changed = false;
      const next = current.map((item) => {
        if (item.id !== id) return item;
        const same = (Object.keys(changes) as (keyof Item)[]).every(
          (key) => item[key] === changes[key],
        );
        if (same) return item;
        changed = true;
        return { ...item, ...changes };
      });
      return changed ? next : current;
    });

  const busy = items.some(
    (item) => item.upload === "queued" || item.upload === "uploading",
  );
  const toSend = items.filter(
    (item) => item.upload === "idle" || item.upload === "error",
  );

  // Les jobs à suivre, sous forme de chaîne : l'effet ne redémarre pas à chaque
  // évènement de progression, seulement quand cette liste change
  const pollIds = items
    .flatMap((item) =>
      item.job && !isFinal(item.status) ? [item.job.job_id] : [],
    )
    .join(",");

  // Interroge le backend pour tous les jobs non terminés. Une interrogation démarre
  // seulement quand la précédente est finie, et elle est annulée si la liste change.
  useEffect(() => {
    if (!pollIds) return;
    const ids = pollIds.split(",").map(Number);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      const changes = new Map<number, JobStatus | "GONE">();
      await Promise.all(
        ids.map(async (jobId) => {
          try {
            const result = await fetchJobStatus(jobId, controller.signal);
            if (result !== null) changes.set(jobId, result);
          } catch {
            // on réessaie au prochain passage
          }
        }),
      );
      if (controller.signal.aborted) return;

      if (changes.size > 0) {
        setItems((current) =>
          current.map((item) => {
            const result = item.job && changes.get(item.job.job_id);
            if (!result) return item;
            if (result === "GONE") {
              return {
                ...item,
                status: "FAILED",
                error: "Contenu expiré ou introuvable sur le serveur",
              };
            }
            return result === item.status ? item : { ...item, status: result };
          }),
        );
      }
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    };

    timer = setTimeout(tick, POLL_INTERVAL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [pollIds, setItems]);

  const addFiles = (files: File[]) => {
    const problems: string[] = [];
    const accepted: File[] = [];

    for (const file of files) {
      if (!isMp4(file)) {
        problems.push(`${file.name} : seuls les fichiers MP4 sont acceptés`);
      } else if (
        items.some((item) => sameFile(item.file, file)) ||
        accepted.some((other) => sameFile(other, file))
      ) {
        problems.push(`${file.name} : déjà dans la liste`);
      } else {
        accepted.push(file);
      }
    }

    setNotice(problems.length > 0 ? problems.join(" · ") : null);
    if (accepted.length === 0) return;

    setItems((current) => [
      ...current,
      ...accepted.map(
        (file): Item => ({
          id: nextId.current++,
          file,
          upload: "idle",
          progress: 0,
          job: null,
          status: null,
          error: null,
        }),
      ),
    ]);
  };

  const upload = async () => {
    const batch = toSend;
    const signal = lifetime.current?.signal;
    if (batch.length === 0 || !signal) return;

    setNotice(null);
    batch.forEach((item) =>
      patch(item.id, { upload: "queued", progress: 0, error: null }),
    );

    // petit pool : au plus UPLOAD_CONCURRENCY envois en même temps
    let next = 0;
    const worker = async () => {
      while (next < batch.length) {
        const item = batch[next++];
        patch(item.id, { upload: "uploading" });
        try {
          const job = await sendFile(
            item.file,
            (progress) => patch(item.id, { progress }),
            signal,
          );
          patch(item.id, { upload: "sent", progress: 100, job, status: "PENDING" });
        } catch (error) {
          if (isAbortError(error)) return;
          patch(item.id, {
            upload: "error",
            error: error instanceof Error ? error.message : "Envoi échoué",
          });
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(UPLOAD_CONCURRENCY, batch.length) }, worker),
    );
  };

  const clear = () => {
    setItems([]);
    setNotice(null);
  };

  return { items, notice, busy, toSend, addFiles, upload, clear };
};
