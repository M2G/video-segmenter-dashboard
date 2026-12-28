// Faux XMLHttpRequest pilotable depuis les tests (l'envoi ne se termine que sur respond())

type ProgressEvent = { lengthComputable: boolean; loaded: number; total: number };

export class FakeXHR {
  static instances: FakeXHR[] = [];

  upload: { onprogress: ((event: ProgressEvent) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = "";
  aborted = false;

  constructor() {
    FakeXHR.instances.push(this);
  }

  open() {}
  send() {}

  abort() {
    this.aborted = true;
    this.onabort?.();
  }

  respond(status: number, body: string) {
    this.status = status;
    this.responseText = body;
    this.onload?.();
  }

  static reset() {
    FakeXHR.instances = [];
  }
}
