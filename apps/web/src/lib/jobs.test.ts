import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeXHR } from "@/test/fake-xhr";
import {
  type Item,
  fetchJobStatus,
  formatSize,
  isAbortError,
  isMp4,
  sendFile,
  summarize,
} from "./jobs";

const file = (name: string, type = "video/mp4") => new File(["x"], name, { type });

describe("fetchJobStatus", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubFetch = (response: Partial<Response> & { json?: () => Promise<unknown> }) =>
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

  it("renvoie le statut quand il est valide", async () => {
    stubFetch({ ok: true, status: 200, json: async () => ({ status: "DONE" }) });
    expect(await fetchJobStatus(1, new AbortController().signal)).toBe("DONE");
  });

  it("renvoie GONE sur un 404", async () => {
    stubFetch({ ok: false, status: 404 });
    expect(await fetchJobStatus(1, new AbortController().signal)).toBe("GONE");
  });

  it("renvoie null sur une erreur serveur", async () => {
    stubFetch({ ok: false, status: 500 });
    expect(await fetchJobStatus(1, new AbortController().signal)).toBeNull();
  });

  it("renvoie null pour un statut inconnu ou une forme inattendue", async () => {
    stubFetch({ ok: true, status: 200, json: async () => ({ status: "BIZARRE" }) });
    expect(await fetchJobStatus(1, new AbortController().signal)).toBeNull();
    stubFetch({ ok: true, status: 200, json: async () => "texte" });
    expect(await fetchJobStatus(1, new AbortController().signal)).toBeNull();
  });
});

describe("sendFile", () => {
  beforeEach(() => {
    FakeXHR.reset();
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("renvoie le job et la progression", async () => {
    const progress: number[] = [];
    const promise = sendFile(file("a.mp4"), (p) => progress.push(p), new AbortController().signal);
    const xhr = FakeXHR.instances[0];
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 200 });
    xhr.respond(201, '{"job_id": 7}');
    expect(await promise).toEqual({ job_id: 7 });
    expect(progress).toEqual([25]);
  });

  it("remonte le message d'erreur du backend", async () => {
    const promise = sendFile(file("a.mp4"), () => {}, new AbortController().signal);
    FakeXHR.instances[0].respond(413, '{"error": "fichier trop gros"}');
    await expect(promise).rejects.toThrow("fichier trop gros");
  });

  it("utilise le code HTTP quand la réponse n'est pas du JSON", async () => {
    const promise = sendFile(file("a.mp4"), () => {}, new AbortController().signal);
    FakeXHR.instances[0].respond(502, "<html>Bad gateway</html>");
    await expect(promise).rejects.toThrow("Erreur 502");
  });

  it("refuse une réponse 2xx sans job_id", async () => {
    const promise = sendFile(file("a.mp4"), () => {}, new AbortController().signal);
    FakeXHR.instances[0].respond(200, "{}");
    await expect(promise).rejects.toThrow("Réponse invalide du serveur");
  });

  it("s'annule avec le signal", async () => {
    const controller = new AbortController();
    const promise = sendFile(file("a.mp4"), () => {}, controller.signal);
    controller.abort();
    const error = await promise.catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(FakeXHR.instances[0].aborted).toBe(true);
  });

  it("n'envoie rien si le signal est déjà annulé", async () => {
    const controller = new AbortController();
    controller.abort();
    const error = await sendFile(file("a.mp4"), () => {}, controller.signal).catch(
      (e: unknown) => e,
    );
    expect(isAbortError(error)).toBe(true);
    expect(FakeXHR.instances).toHaveLength(0);
  });
});

describe("isMp4 et formatSize", () => {
  it("accepte les MP4 par type ou par extension", () => {
    expect(isMp4(file("a.mp4", ""))).toBe(true);
    expect(isMp4(file("A.MP4", ""))).toBe(true);
    expect(isMp4(file("a.bin", "video/mp4"))).toBe(true);
    expect(isMp4(file("a.mkv", "video/x-matroska"))).toBe(false);
  });

  it("formate les tailles", () => {
    expect(formatSize(512 * 1024)).toBe("512 Ko");
    expect(formatSize(204 * 1024 * 1024)).toBe("204.0 Mo");
    expect(formatSize(2 * 1024 * 1024 * 1024)).toBe("2.00 Go");
  });
});

describe("summarize", () => {
  const item = (changes: Partial<Item>): Item => ({
    id: 1,
    file: file("a.mp4"),
    upload: "idle",
    progress: 0,
    job: null,
    status: null,
    error: null,
    ...changes,
  });

  it("résume l'état de la liste", () => {
    expect(summarize([])).toBe("");
    expect(
      summarize([
        item({ upload: "uploading" }),
        item({ upload: "sent", status: "PROCESSING", job: { job_id: 1 } }),
        item({ upload: "sent", status: "DONE", job: { job_id: 2 } }),
        item({ upload: "sent", status: "DONE", job: { job_id: 3 } }),
        item({ upload: "error" }),
      ]),
    ).toBe("1 en cours d'envoi, 1 en cours de traitement, 2 terminées, 1 en échec");
  });
});
