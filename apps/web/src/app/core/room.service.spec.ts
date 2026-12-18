import {
  CAMERA_CEILING,
  SCREEN_SHARE_CEILING,
  roomOptionsFor,
} from './room.service';

describe('roomOptionsFor', () => {
  it('enables 1080p only with explicit permission and a null plan cap', () => {
    const limits = {
      maxParticipants: null,
      maxDurationSeconds: null,
      video: null,
      allowFullHd: true as const,
    };
    expect(roomOptionsFor(limits)).toMatchObject({
      videoCaptureDefaults: {
        resolution: { width: 1920, height: 1080, frameRate: 30 },
      },
      publishDefaults: {
        videoEncoding: { maxBitrate: 2_500_000, maxFramerate: 30 },
        screenShareEncoding: SCREEN_SHARE_CEILING,
      },
    });
    expect(roomOptionsFor().videoCaptureDefaults?.resolution?.height).toBe(720);
    expect(
      roomOptionsFor({
        ...limits,
        video: { width: 854, height: 480, frameRate: 24, maxBitrate: 700_000 },
      }).videoCaptureDefaults?.resolution?.height,
    ).toBe(480);
  });

  it('applies the camera capture and encoding ceiling returned by the API', () => {
    expect(
      roomOptionsFor({
        maxParticipants: 10,
        maxDurationSeconds: 1800,
        video: {
          width: 854,
          height: 480,
          frameRate: 24,
          maxBitrate: 700_000,
        },
      }),
    ).toMatchObject({
      videoCaptureDefaults: {
        resolution: { width: 854, height: 480, frameRate: 24 },
      },
      publishDefaults: {
        videoEncoding: { maxBitrate: 700_000, maxFramerate: 24 },
      },
    });
  });

  it('caps camera and screen share when the plan sets no video limit', () => {
    const opts = roomOptionsFor({
      maxParticipants: null,
      maxDurationSeconds: null,
      video: null,
    });
    expect(opts.videoCaptureDefaults?.resolution).toEqual({
      width: CAMERA_CEILING.width,
      height: CAMERA_CEILING.height,
      frameRate: CAMERA_CEILING.frameRate,
    });
    expect(opts.publishDefaults?.videoEncoding).toEqual({
      maxBitrate: 900_000,
      maxFramerate: 24,
    });
    expect(opts.publishDefaults?.screenShareEncoding).toEqual({
      maxBitrate: 1_500_000,
      maxFramerate: 15,
    });
    expect(SCREEN_SHARE_CEILING.maxFramerate).toBe(15);
  });

  it('never lets a plan lift the camera above the 720p/900kbps ceiling', () => {
    const opts = roomOptionsFor({
      maxParticipants: 10,
      maxDurationSeconds: null,
      video: {
        width: 1920,
        height: 1080,
        frameRate: 30,
        maxBitrate: 3_000_000,
      },
    });
    expect(opts.videoCaptureDefaults?.resolution).toEqual({
      width: 1280,
      height: 720,
      frameRate: 24,
    });
    expect(opts.publishDefaults?.videoEncoding?.maxBitrate).toBe(900_000);
  });

  it('applies the screen-share ceiling on the free plan too', () => {
    const opts = roomOptionsFor();
    expect(opts.publishDefaults?.screenShareEncoding?.maxFramerate).toBe(15);
  });
});
