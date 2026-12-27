import {
  type ChangeEvent,
  type CSSProperties,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { CircleAlert, CircleCheck, Download, Film, LoaderCircle } from "lucide-react";
import "./tailwind.css";
import "./css/app.scss";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Job = { job_id: number; filename: string };
type JobStatus = "PENDING" | "PROCESSING" | "DONE" | "FAILED";
// idle : choisi, pas encore envoye | queued : en attente d'un emplacement d'envoi
// uploading : en cours d'envoi | sent : recu par le backend (le job existe) | error : envoi echoue
type UploadState = "idle" | "queued" | "uploading" | "sent" | "error";

type Item = {
  id: number;
  file: File;
  upload: UploadState;
  progress: number;
  job: Job | null;
  status: JobStatus | null;
  error: string | null;
};

// Nombre d'envois simultanes : les videos sont lourdes, on evite de saturer la connexion
const UPLOAD_CONCURRENCY = 3;

const isFinal = (status: JobStatus | null) =>
  status === "DONE" || status === "FAILED";

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
    : `${Math.round(bytes / 1024)} Ko`;

const STATUS_BADGE: Record<
  JobStatus,
  { label: string; variant: "secondary" | "default" | "destructive" }
> = {
  PENDING: { label: "En attente", variant: "secondary" },
  PROCESSING: { label: "Traitement en cours", variant: "secondary" },
  DONE: { label: "Terminé", variant: "default" },
  FAILED: { label: "Échec", variant: "destructive" },
};

const StatusIcon = ({ status }: { status: JobStatus }) => {
  if (status === "DONE") return <CircleCheck />;
  if (status === "FAILED") return <CircleAlert />;
  return <LoaderCircle className="animate-spin" />;
};

// fetch ne donne pas la progression d'un envoi : on passe par XMLHttpRequest
const sendFile = (file: File, onProgress: (percent: number) => void) =>
  new Promise<Job>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/jobs");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      let data: { error?: string } & Partial<Job> = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // reponse non JSON : on garde le code HTTP
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as Job);
      } else {
        reject(new Error(data.error ?? `Erreur ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Serveur injoignable"));

    const body = new FormData();
    body.append("file", file);
    xhr.send(body);
  });

const ItemBadge = ({ item }: { item: Item }) => {
  if (item.upload === "sent" && item.status) {
    const badge = STATUS_BADGE[item.status];
    return (
      <Badge variant={badge.variant}>
        <StatusIcon status={item.status} />
        {badge.label}
      </Badge>
    );
  }
  if (item.upload === "uploading") {
    return (
      <Badge variant="secondary">
        <LoaderCircle className="animate-spin" />
        Envoi {item.progress} %
      </Badge>
    );
  }
  if (item.upload === "queued") return <Badge variant="secondary">En file</Badge>;
  if (item.upload === "error") {
    return (
      <Badge variant="destructive">
        <CircleAlert />
        Envoi échoué
      </Badge>
    );
  }
  return <Badge variant="secondary">Prêt</Badge>;
};

const ItemRow = ({ item }: { item: Item }) => (
  <li className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate font-medium">{item.file.name}</p>
        <p className="text-muted-foreground">
          {formatSize(item.file.size)}
          {item.job && ` · Job #${item.job.job_id}`}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <ItemBadge item={item} />
        {item.job && item.status === "DONE" && (
          <a
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={`/api/jobs/${item.job.job_id}/download`}
          >
            <Download />
            Télécharger
          </a>
        )}
      </div>
    </div>

    {item.upload === "uploading" && (
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={item.progress}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full bg-primary transition-[width]"
          style={{ width: `${item.progress}%` }}
        />
      </div>
    )}

    {item.error && (
      <p className="flex items-center gap-2 text-destructive">
        <CircleAlert className="size-4 shrink-0" />
        {item.error}
      </p>
    )}
  </li>
);

const App = () => {
  const [items, setItems] = useState<Item[]>([]);
  const nextId = useRef(1);

  const patch = (id: number, changes: Partial<Item>) =>
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    );

  const busy = items.some(
    (item) => item.upload === "queued" || item.upload === "uploading",
  );
  const toSend = items.filter(
    (item) => item.upload === "idle" || item.upload === "error",
  );

  // Les jobs a suivre, sous forme de chaine : l'effet ne redemarre pas a chaque
  // evenement de progression, seulement quand cette liste change
  const pollIds = items
    .flatMap((item) =>
      item.job && !isFinal(item.status) ? [item.job.job_id] : [],
    )
    .join(",");

  // Interroge le backend toutes les 2 s pour tous les jobs non termines
  useEffect(() => {
    if (!pollIds) return;
    const ids = pollIds.split(",").map(Number);

    const timer = setInterval(() => {
      ids.forEach(async (jobId) => {
        try {
          const response = await fetch(`/api/jobs/${jobId}`);
          if (!response.ok) return;
          const data = await response.json();
          setItems((current) =>
            current.map((item) =>
              item.job?.job_id === jobId
                ? { ...item, status: data.status as JobStatus }
                : item,
            ),
          );
        } catch {
          // on reessaie au prochain tick
        }
      });
    }, 2000);

    return () => clearInterval(timer);
  }, [pollIds]);

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // permet de re-choisir le meme fichier plus tard
    event.target.value = "";
    if (files.length === 0) return;

    const added: Item[] = files.map((file) => ({
      id: nextId.current++,
      file,
      upload: "idle",
      progress: 0,
      job: null,
      status: null,
      error: null,
    }));
    setItems((current) => [...current, ...added]);
  };

  const onUpload = async () => {
    const batch = toSend;
    if (batch.length === 0) return;

    batch.forEach((item) =>
      patch(item.id, { upload: "queued", progress: 0, error: null }),
    );

    // petit pool : au plus UPLOAD_CONCURRENCY envois en meme temps
    let next = 0;
    const worker = async () => {
      while (next < batch.length) {
        const item = batch[next++];
        patch(item.id, { upload: "uploading" });
        try {
          const job = await sendFile(item.file, (progress) =>
            patch(item.id, { progress }),
          );
          patch(item.id, { upload: "sent", progress: 100, job, status: "PENDING" });
        } catch (error) {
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

  const onClear = () => setItems([]);

  return (
    <div className="o-zone c-upload">
      <div className="o-grid c-upload__grid">
        <div className="o-grid__row c-upload__row">
          <div className="o-col--half">
            <Card
              className="w-full"
              style={{ "--card-spacing": "1.75rem" } as CSSProperties}
            >
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-xl">
                  <Film className="size-5" />
                  Envoyer des vidéos
                </CardTitle>
                <CardDescription>
                  Choisis un ou plusieurs fichiers MP4 à envoyer au video-orchestrator.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-6">
                <div className="grid gap-3">
                  <label htmlFor="video-file" className="text-sm font-medium">
                    Fichiers MP4
                  </label>
                  <Input
                    id="video-file"
                    type="file"
                    accept=".mp4"
                    multiple
                    onChange={onChange}
                  />
                </div>

                {items.length > 0 && (
                  <ul className="flex max-h-96 flex-col gap-3 overflow-y-auto">
                    {items.map((item) => (
                      <ItemRow key={item.id} item={item} />
                    ))}
                  </ul>
                )}
              </CardContent>
              <CardFooter className="gap-3">
                <Button onClick={onUpload} disabled={busy || toSend.length === 0}>
                  {busy && <LoaderCircle className="animate-spin" />}
                  {busy
                    ? "Envoi..."
                    : toSend.length > 1
                      ? `Envoyer (${toSend.length})`
                      : "Envoyer"}
                </Button>
                {items.length > 0 && (
                  <Button variant="ghost" onClick={onClear} disabled={busy}>
                    Vider la liste
                  </Button>
                )}
              </CardFooter>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
};

createRoot(document.getElementById("root")!).render(<App />);
