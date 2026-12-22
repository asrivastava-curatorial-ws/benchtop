/**
 * Opening a camera picked from a list, in web views whose camera ids change.
 *
 * WebKitGTK (the Linux web view) finds cameras through the desktop's camera
 * portal (PipeWire) when the portal answers within WebKit's very short wait,
 * and through Video4Linux when it does not. The two give one camera different
 * ids, so the id taken from enumerateDevices() can be unknown by the time the
 * camera is opened, and getUserMedia() with that exact id fails ("Video capture
 * was requested but no device was found"). openCamera() asks for the exact id,
 * then lists the cameras again and finds the same one by its name, then lets
 * the web view pick the nearest camera, and says when the camera that opened
 * seems to be another one.
 */

export interface CameraChoice {
  /** The deviceId from enumerateDevices(), or '' for the system's default camera. */
  id: string;
  /** Its label from the same list, used to find it again if the id changes. */
  label?: string;
}

export type CameraShape = Omit<MediaTrackConstraints, 'deviceId' | 'groupId'>;

export interface OpenedCamera {
  stream: MediaStream;
  /** The camera's id now, which can differ from the one asked for. */
  id: string;
  label: string;
  /** exact: as asked; relisted: found again by name after its id changed; nearest: the web view's pick; default: no camera was named. */
  how: 'exact' | 'relisted' | 'nearest' | 'default';
  /** False when the camera that opened seems to be a different one from the one asked for. */
  same: boolean;
}

export type CameraDevices = Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>;

const nameOf = (error: unknown) => (error && typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : '');

const MISSING = new Set(['OverconstrainedError', 'NotFoundError', 'ConstraintNotSatisfiedError', 'DevicesNotFoundError']);

/** True when an error means the camera asked for is not there (rather than refused or busy). */
export const isMissingCamera = (error: unknown) => MISSING.has(nameOf(error));

/** A camera's name without what systems add to it: "default: ", " (V4L2)", a USB id such as " (046d:0825)". */
export function cameraName(label: string): string {
  let name = label.trim().replace(/^default:\s*/i, '');
  for (;;) {
    const next = name.replace(/\s*\((?:v4l2|libcamera|pipewire|[0-9a-f]{4}:[0-9a-f]{4})\)\s*$/i, '');
    if (next === name) break;
    name = next;
  }
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function sameCamera(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = cameraName(a);
  return x !== '' && x === cameraName(b);
}

export async function listCameras(devices: CameraDevices): Promise<MediaDeviceInfo[]> {
  return (await devices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
}

/** The camera in a fresh list that is the one chosen: the same id, else the only one with the same name, else the only camera there is when names are hidden. */
export function findCamera(list: readonly MediaDeviceInfo[], choice: CameraChoice): MediaDeviceInfo | undefined {
  const byId = choice.id ? list.find((d) => d.deviceId === choice.id) : undefined;
  if (byId) return byId;
  if (choice.label) {
    const named = list.filter((d) => sameCamera(d.label, choice.label));
    return named.length === 1 ? named[0] : undefined;
  }
  return list.length === 1 ? list[0] : undefined;
}

/** An error that says what to do, whatever the web view reported. */
export function cameraError(error: unknown, label?: string): Error {
  const name = nameOf(error);
  const which = label ? `“${label}”` : 'The camera';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return new Error('Camera use was refused. Allow Benchtop to use the camera in the system’s privacy settings, then try again.');
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return new Error(`${which} could not be started. Close any other app that is using it, then try again.`);
  }
  if (MISSING.has(name)) return new Error(`${which} was not found. Check that it is plugged in, then list the cameras again.`);
  const message = error instanceof Error || (error && typeof error === 'object' && 'message' in error) ? String((error as { message: unknown }).message) : '';
  return new Error(message || (name ? `${which} could not be opened (${name}).` : `${which} could not be opened.`));
}

/** Opens the chosen camera, finding it again if its id changed since it was listed. */
export async function openCamera(devices: CameraDevices, choice: CameraChoice, shape: CameraShape = {}): Promise<OpenedCamera> {
  const open = (deviceId?: ConstrainDOMString) => devices.getUserMedia({ video: deviceId === undefined ? { ...shape } : { ...shape, deviceId } });
  const done = (stream: MediaStream, how: OpenedCamera['how'], asked = choice.id): OpenedCamera => {
    const track = stream.getVideoTracks()[0];
    const label = track?.label ?? '';
    const id = (typeof track?.getSettings === 'function' ? track.getSettings().deviceId : undefined) ?? '';
    const same = how !== 'nearest' || !choice.label || !label || sameCamera(label, choice.label);
    return { stream, id: id || asked, label: label || choice.label || '', how, same };
  };
  try {
    if (!choice.id) return done(await open(), 'default');
    const tried = new Set<string>();
    let last: unknown;
    let id = choice.id;
    // Up to three tries: a web view whose list flips between two sources can flip again between listing and opening.
    for (let round = 0; round < 3 && id && !tried.has(id); round++) {
      tried.add(id);
      try {
        return done(await open({ exact: id }), id === choice.id ? 'exact' : 'relisted', id);
      } catch (error) {
        if (!isMissingCamera(error)) throw error;
        last = error;
      }
      id = findCamera(await listCameras(devices), choice)?.deviceId ?? '';
    }
    try {
      // The web view picks the camera nearest to the old id; for a single camera that is the one.
      return done(await open({ ideal: choice.id }), 'nearest', '');
    } catch (error) {
      throw isMissingCamera(error) ? (last ?? error) : error;
    }
  } catch (error) {
    throw cameraError(error, choice.label);
  }
}

/**
 * Indexes (into opened) of cameras that are a repeat of one opened before them: the same id, or the same
 * name when different cameras were asked for. Two cameras of one model share a name, so a name alone is
 * not enough.
 */
export function repeatedCameras(opened: readonly { id: string; label: string; asked?: string }[]): number[] {
  return opened.flatMap((cam, i) =>
    opened.slice(0, i).some((e) => (cam.id !== '' && cam.id === e.id) || (sameCamera(cam.label, e.label) && !!cam.asked && !!e.asked && !sameCamera(cam.asked, e.asked))) ? [i] : [],
  );
}
