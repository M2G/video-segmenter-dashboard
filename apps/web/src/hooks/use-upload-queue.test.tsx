import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeXHR } from "@/test/fake-xhr";
import { useUploadQueue } from "./use-upload-queue";

const mp4 = (name: string, size = 1) =>
  new File([new Uint8Array(size)], name, { type: "video/mp4", lastModified: 1 });

const answer = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => {
  FakeXHR.reset();
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ajout de fichiers", () => {
  it("refuse les fichiers non MP4 et les doublons", () => {
    const { result } = renderHook(() => useUploadQueue());

    act(() => {
      result.current.addFiles([
        mp4("a.mp4"),
        new File(["x"], "b.mkv", { type: "video/x-matroska" }),
        mp4("a.mp4"),
      ]);
    });

    expect(result.current.items.map((i) => i.file.name)).toEqual(["a.mp4"]);
    expect(result.current.notice).toContain("b.mkv");
    expect(result.current.notice).toContain("déjà dans la liste");

    act(() => result.current.addFiles([mp4("a.mp4")]));
    expect(result.current.items).toHaveLength(1);
  });
});

describe("envoi", () => {
  it("envoie au plus 3 fichiers à la fois", async () => {
    const { result } = renderHook(() => useUploadQueue());
    act(() => result.current.addFiles(["a", "b", "c", "d", "e"].map((n) => mp4(`${n}.mp4`))));

    act(() => {
      void result.current.upload();
    });
    expect(FakeXHR.instances).toHaveLength(3);

    await act(async () => FakeXHR.instances[0].respond(201, '{"job_id": 1}'));
    expect(FakeXHR.instances).toHaveLength(4);

    for (let i = 1; FakeXHR.instances[i]; i++) {
      await act(async () => FakeXHR.instances[i].respond(201, `{"job_id": ${i + 1}}`));
    }
    expect(FakeXHR.instances).toHaveLength(5);
    expect(result.current.items.every((i) => i.upload === "sent" && i.status === "PENDING")).toBe(
      true,
    );
  });

  it("marque l'échec d'un envoi et permet de le renvoyer", async () => {
    const { result } = renderHook(() => useUploadQueue());
    act(() => result.current.addFiles([mp4("a.mp4")]));
    act(() => {
      void result.current.upload();
    });
    await act(async () => FakeXHR.instances[0].respond(500, '{"error": "boum"}'));

    expect(result.current.items[0]).toMatchObject({ upload: "error", error: "boum" });
    expect(result.current.toSend).toHaveLength(1);
  });

  it("annule les envois en cours au démontage", () => {
    const { result, unmount } = renderHook(() => useUploadQueue());
    act(() => result.current.addFiles([mp4("a.mp4")]));
    act(() => {
      void result.current.upload();
    });
    unmount();
    expect(FakeXHR.instances[0].aborted).toBe(true);
  });
});

describe("suivi des jobs", () => {
  const withSentJob = async () => {
    const hook = renderHook(() => useUploadQueue());
    act(() => hook.result.current.addFiles([mp4("a.mp4")]));
    act(() => {
      void hook.result.current.upload();
    });
    await act(async () => FakeXHR.instances[0].respond(201, '{"job_id": 1}'));
    return hook;
  };

  it("met le statut à jour, puis s'arrête une fois terminé", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer(200, { status: "PROCESSING" }))
      .mockResolvedValueOnce(answer(200, { status: "DONE" }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = await withSentJob();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.items[0].status).toBe("PROCESSING");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.items[0].status).toBe("DONE");

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("marque un job introuvable comme échoué et ne l'interroge plus", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(answer(404, {}));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = await withSentJob();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.items[0]).toMatchObject({
      status: "FAILED",
      error: "Contenu expiré ou introuvable sur le serveur",
    });

    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("réessaie après une erreur réseau", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("réseau coupé"))
      .mockResolvedValueOnce(answer(200, { status: "DONE" }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = await withSentJob();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.items[0].status).toBe("PENDING");
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.items[0].status).toBe("DONE");
  });

  it("annule la requête en cours et arrête les passages au démontage", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = await withSentJob();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(signal?.aborted).toBe(false);

    unmount();
    expect(signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
