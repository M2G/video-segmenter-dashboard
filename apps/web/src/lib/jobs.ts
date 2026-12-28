// Types et appels réseau vers le video-orchestrator (/api est proxifié vers le backend).

export type Job = { job_id: number };
export type JobStatus = "PENDING" | "PROCESSING" | "DONE" | "FAILED";

// idle : choisi, pas encore envoyé | queued : en attente d'un emplacement d'envoi
// uploading : en cours d'envoi | sent : reçu par le backend (le job existe) | error : envoi échoué
export type UploadState = "idle" | "queued" | "uploading" | "sent" | "error";

export type Item = {
  id: number;
  file: File;
  upload: UploadState;
  progress: number;
  job: Job | null;
  status: JobStatus | null;
  error: string | null;
};

// Résultat d'une interrogation du backend : un statut, "GONE" (job introuvable ou expiré,
// il ne changera plus) ou null (réponse inexploitable : on réessaiera)
export type JobPoll = JobStatus | "GONE" | null;

const JOB_STATUSES: readonly JobStatus[] = ["PENDING", "PROCESSING", "DONE", "FAILED"];

export const isFinal = (status: JobStatus | null) =>
  status === "DONE" || status === "FAILED";

const isJobStatus = (value: unknown): value is JobStatus =>
  JOB_STATUSES.includes(value as JobStatus);

const isJob = (value: unknown): value is Job =>
  typeof value === "object" &&
  value !== null &&
  "job_id" in value &&
  typeof value.job_id === "number";

const abortError = () => new DOMException("Envoi annulé", "AbortError");

export const isAbortError = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";

// fetch ne donne pas la progression d'un envoi : on passe par XMLHttpRequest
export const sendFile = (
  file: File,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
) =>
  new Promise<Job>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }

    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const done = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });

    xhr.open("POST", "/api/jobs");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      done();
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // réponse non JSON : on garde le code HTTP
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        if (isJob(data)) resolve({ job_id: data.job_id });
        else reject(new Error("Réponse invalide du serveur"));
        return;
      }

      const message =
        typeof data === "object" && data !== null && "error" in data
          ? data.error
          : null;
      reject(new Error(typeof message === "string" ? message : `Erreur ${xhr.status}`));
    };

    xhr.onerror = () => {
      done();
      reject(new Error("Serveur injoignable"));
    };

    xhr.onabort = () => {
      done();
      reject(abortError());
    };

    const body = new FormData();
    body.append("file", file);
    xhr.send(body);
  });

export const fetchJobStatus = async (
  jobId: number,
  signal: AbortSignal,
): Promise<JobPoll> => {
  const response = await fetch(`/api/jobs/${jobId}`, { signal });
  
  if (response.status === 404) return "GONE";
  if (!response.ok) return null;

  const data: unknown = await response.json();
  const status =
    typeof data === "object" && data !== null && "status" in data
      ? data.status
      : null;
  return isJobStatus(status) ? status : null;
};

// Seuls les MP4 sont acceptés par le pipeline de segmentation
export const isMp4 = (file: File) =>
  file.type === "video/mp4" || file.name.toLowerCase().endsWith(".mp4");

export const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 * 1024
    ? `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`
    : bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
      : `${Math.round(bytes / 1024)} Ko`;

// Phrase lue par les lecteurs d'écran (une seule zone « live » pour toute la liste)
export const summarize = (items: Item[]) => {
  const count = (predicate: (item: Item) => boolean) => items.filter(predicate).length;
  const sending = count((i) => i.upload === "queued" || i.upload === "uploading");
  const processing = count((i) => i.upload === "sent" && !isFinal(i.status));
  const done = count((i) => i.status === "DONE");
  const failed = count((i) => i.status === "FAILED" || i.upload === "error");

  const parts = [
    sending > 0 && `${sending} en cours d'envoi`,
    processing > 0 && `${processing} en cours de traitement`,
    done > 0 && `${done} terminée${done > 1 ? "s" : ""}`,
    failed > 0 && `${failed} en échec`,
  ].filter(Boolean);

  return parts.join(", ");
};
