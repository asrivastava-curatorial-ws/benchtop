import { describe, expect, it } from 'vitest';
import { type CameraDevices, cameraError, cameraName, findCamera, openCamera, repeatedCameras, sameCamera } from '../../src/lib/camera';

interface Cam {
  id: string;
  label: string;
}

/** A stand-in for navigator.mediaDevices. WebKit's OverconstrainedError is not an Error, so neither is this one's. */
class FakeMedia implements CameraDevices {
  opens: MediaTrackConstraints[] = [];
  lists = 0;
  constructor(
    /** The cameras as listed by the nth call to enumerateDevices(). */
    private listed: (n: number) => Cam[],
    /** The cameras as seen by the nth call to getUserMedia(). */
    private seen: (n: number) => Cam[] = listed,
    private refuse?: string,
  ) {}
  async enumerateDevices() {
    const cams = this.listed(this.lists++);
    return cams.map((c) => ({ kind: 'videoinput', deviceId: c.id, label: c.label, groupId: '', toJSON: () => ({}) })) as MediaDeviceInfo[];
  }
  async getUserMedia(constraints?: MediaStreamConstraints) {
    const video = (constraints?.video ?? {}) as MediaTrackConstraints;
    this.opens.push(video);
    if (this.refuse) throw { name: this.refuse, message: '' };
    const cams = this.seen(this.opens.length - 1);
    const want = video.deviceId as ConstrainDOMStringParameters | undefined;
    let cam: Cam | undefined;
    if (want?.exact) {
      cam = cams.find((c) => c.id === want.exact);
      if (!cam) throw { name: 'OverconstrainedError', message: 'Invalid constraint', constraint: 'deviceId' };
    } else cam = cams.find((c) => c.id === want?.ideal) ?? cams[0];
    if (!cam) throw { name: 'NotFoundError', message: 'No camera' };
    const track = { label: cam.label, getSettings: () => ({ deviceId: cam.id }), stop() {} };
    return { getVideoTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
  }
}

const C920 = 'HD Pro Webcam C920';

describe('camera', () => {
  it('opens the camera asked for by its id', async () => {
    const media = new FakeMedia(() => [{ id: 'a', label: C920 }]);
    const cam = await openCamera(media, { id: 'a', label: C920 }, { width: { ideal: 1920 } });
    expect(cam).toMatchObject({ id: 'a', label: C920, how: 'exact', same: true });
    expect(media.opens).toEqual([{ width: { ideal: 1920 }, deviceId: { exact: 'a' } }]);
  });

  it('finds the camera again by name when the web view changed its id (WebKitGTK portal vs Video4Linux)', async () => {
    // Listed through the PipeWire portal; opened after the portal timed out, through Video4Linux.
    const media = new FakeMedia(
      () => [{ id: 'v4l', label: `default: ${C920}` }],
      () => [{ id: 'v4l', label: `default: ${C920}` }],
    );
    const cam = await openCamera(media, { id: 'pw', label: `${C920} (V4L2)` }, { frameRate: { ideal: 30 } });
    expect(cam).toMatchObject({ id: 'v4l', how: 'relisted', same: true });
    expect(media.opens.map((v) => v.deviceId)).toEqual([{ exact: 'pw' }, { exact: 'v4l' }]);
  });

  it('lets the web view pick when no id ever matches, and says whether it is the same camera', async () => {
    const one = new FakeMedia(
      () => [{ id: 'listed', label: C920 }],
      () => [{ id: 'other-hash', label: C920 }],
    );
    expect(await openCamera(one, { id: 'listed', label: C920 })).toMatchObject({ how: 'nearest', same: true, id: 'other-hash' });
    expect(one.opens.map((v) => v.deviceId)).toEqual([{ exact: 'listed' }, { ideal: 'listed' }]);

    const gone = new FakeMedia(() => [{ id: 'b', label: 'Integrated Camera' }]);
    expect(await openCamera(gone, { id: 'a', label: C920 })).toMatchObject({ how: 'nearest', same: false, label: 'Integrated Camera' });
  });

  it('gives up on ids that keep changing after three tries', async () => {
    const media = new FakeMedia(
      (n) => [{ id: `list-${n}`, label: C920 }],
      (n) => [{ id: `open-${n}`, label: C920 }],
    );
    const cam = await openCamera(media, { id: 'first', label: C920 });
    expect(cam.how).toBe('nearest');
    expect(media.opens.map((v) => v.deviceId)).toEqual([{ exact: 'first' }, { exact: 'list-0' }, { exact: 'list-1' }, { ideal: 'first' }]);
  });

  it('opens the default camera without naming one, and explains failures', async () => {
    const media = new FakeMedia(() => [{ id: 'a', label: C920 }]);
    expect(await openCamera(media, { id: '' })).toMatchObject({ how: 'default', id: 'a', same: true });
    expect(media.opens).toEqual([{}]);

    const refused = new FakeMedia(() => [], undefined, 'NotAllowedError');
    await expect(openCamera(refused, { id: 'a', label: C920 })).rejects.toThrow(/refused/);
    expect(refused.opens).toHaveLength(1);

    const busy = new FakeMedia(() => [], undefined, 'NotReadableError');
    await expect(openCamera(busy, { id: 'a', label: C920 })).rejects.toThrow(`“${C920}” could not be started`);

    const none = new FakeMedia(() => []);
    await expect(openCamera(none, { id: 'a', label: C920 })).rejects.toThrow(`“${C920}” was not found`);
    expect(cameraError({ name: 'WeirdError' }).message).toBe('The camera could not be opened (WeirdError).');
    expect(cameraError(new Error('Plain')).message).toBe('Plain');
  });

  it('compares camera names the way systems decorate them', () => {
    expect(cameraName(`default: ${C920} (046d:082d)`)).toBe('hd pro webcam c920');
    expect(sameCamera(`${C920} (V4L2)`, `default: ${C920}`)).toBe(true);
    expect(sameCamera('USB Camera', 'USB Camera 2')).toBe(false);
    expect(sameCamera('Camera (front)', 'Camera (back)')).toBe(false);
    expect(sameCamera('', '')).toBe(false);
  });

  it('finds a choice in a fresh list by id, then by a name only one camera has', () => {
    const list = [
      { kind: 'videoinput', deviceId: 'x', label: C920 },
      { kind: 'videoinput', deviceId: 'y', label: C920 },
      { kind: 'videoinput', deviceId: 'z', label: 'Integrated Camera' },
    ] as MediaDeviceInfo[];
    expect(findCamera(list, { id: 'y', label: C920 })?.deviceId).toBe('y');
    expect(findCamera(list, { id: 'old', label: C920 })).toBeUndefined();
    expect(findCamera(list, { id: 'old', label: 'Integrated Camera (V4L2)' })?.deviceId).toBe('z');
    expect(findCamera(list.slice(2), { id: 'old' })?.deviceId).toBe('z');
    expect(findCamera(list, { id: 'old' })).toBeUndefined();
  });

  it('spots a camera that opened twice', () => {
    expect(
      repeatedCameras([
        { id: 'a', label: C920, asked: C920 },
        { id: 'a', label: C920, asked: 'Integrated Camera' },
      ]),
    ).toEqual([1]);
    // Two cameras of one model: same name, different ids, both asked for by that name.
    expect(
      repeatedCameras([
        { id: 'a', label: C920, asked: C920 },
        { id: 'b', label: C920, asked: C920 },
      ]),
    ).toEqual([]);
    // Ids changed between opens, but the names show it is the same camera twice.
    expect(
      repeatedCameras([
        { id: 'a', label: C920, asked: C920 },
        { id: 'b', label: C920, asked: 'Integrated Camera' },
      ]),
    ).toEqual([1]);
  });
});
