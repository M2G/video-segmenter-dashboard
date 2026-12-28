import { CircleAlert, CircleCheck, Download, LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { type Item, type JobStatus, formatSize } from "@/lib/jobs";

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

export const ItemRow = ({ item }: { item: Item }) => (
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
            aria-label={`Télécharger ${item.file.name}`}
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
        aria-label={`Envoi de ${item.file.name}`}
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
