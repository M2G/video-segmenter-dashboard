import { type ChangeEvent, type CSSProperties, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CircleAlert, Film, LoaderCircle } from "lucide-react";
import "./tailwind.css";
import "./css/app.scss";
import { ItemRow } from "@/components/item-row";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useUploadQueue } from "@/hooks/use-upload-queue";
import { summarize } from "@/lib/jobs";

const App = () => {
  const { items, notice, busy, toSend, addFiles, upload, clear } = useUploadQueue();

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // permet de re-choisir le même fichier plus tard
    event.target.value = "";
    if (files.length > 0) addFiles(files);
  };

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
                    accept=".mp4,video/mp4"
                    multiple
                    onChange={onChange}
                  />
                </div>

                {notice && (
                  <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
                    <CircleAlert className="size-4 shrink-0" />
                    {notice}
                  </p>
                )}

                {/* une seule zone annoncée par les lecteurs d'écran pour toute la liste */}
                <p role="status" className="sr-only">
                  {summarize(items)}
                </p>

                {items.length > 0 && (
                  <ul
                    aria-label="Fichiers à envoyer"
                    className="flex max-h-96 flex-col gap-3 overflow-y-auto"
                  >
                    {items.map((item) => (
                      <ItemRow key={item.id} item={item} />
                    ))}
                  </ul>
                )}
              </CardContent>
              <CardFooter className="gap-3">
                <Button onClick={upload} disabled={busy || toSend.length === 0}>
                  {busy && <LoaderCircle className="animate-spin" />}
                  {busy
                    ? "Envoi..."
                    : toSend.length > 1
                      ? `Envoyer (${toSend.length})`
                      : "Envoyer"}
                </Button>
                {items.length > 0 && (
                  <Button variant="ghost" onClick={clear} disabled={busy}>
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

const root = document.getElementById("root");
if (!root) throw new Error("Élément #root introuvable");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
