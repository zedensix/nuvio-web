import { describe, expect, it, vi } from "vitest";
import {
	avcCodecString,
	buildFfmpegArgs,
	buildProbeInfo,
	formatFfmpegHeaders,
	resolveServerTranscodeEnabled,
} from "./transcode.ts";

describe("avcCodecString", () => {
	it("maps H.264 profile and level to an MSE codec string", () => {
		expect(avcCodecString("High", 40)).toBe("avc1.640028");
		expect(avcCodecString("Main", 31)).toBe("avc1.4d401f");
		expect(avcCodecString("Constrained Baseline", 30)).toBe("avc1.42e01e");
		expect(avcCodecString(undefined, undefined)).toBe("avc1.640028");
	});
});

describe("formatFfmpegHeaders", () => {
	it("returns null when empty and CRLF lines otherwise", () => {
		expect(formatFfmpegHeaders(undefined)).toBeNull();
		expect(formatFfmpegHeaders({})).toBeNull();
		expect(
			formatFfmpegHeaders({ "user-agent": "Nuvio", referer: "https://a.test" }),
		).toBe("user-agent: Nuvio\r\nreferer: https://a.test\r\n");
	});
});

describe("buildProbeInfo", () => {
	it("copies H.264 video and transcodes AC-3 audio to stereo AAC", () => {
		const info = buildProbeInfo({
			format: { duration: "5018.048" },
			streams: [
				{
					index: 0,
					codec_type: "video",
					codec_name: "h264",
					profile: "High",
					level: 40,
					pix_fmt: "yuv420p",
				},
				{
					index: 1,
					codec_type: "audio",
					codec_name: "ac3",
					channels: 6,
					tags: { language: "eng", title: "Dolby Digital" },
				},
			],
		});
		expect(info).toEqual({
			duration: 5018.048,
			videoStreamIndex: 0,
			canCopyVideo: true,
			videoCodec: "avc1.640028",
			mime: 'video/mp4; codecs="avc1.640028, mp4a.40.2"',
			audioTracks: [
				{
					id: 0,
					streamIndex: 1,
					label: "Dolby Digital",
					language: "eng",
					original: false,
					codec: "ac3",
					channels: 6,
					copy: false,
				},
			],
		});
	});

	it("transcodes Xvid/MPEG-4 video and copies stereo AAC audio", () => {
		const info = buildProbeInfo({
			format: { duration: "4156.96" },
			streams: [
				{
					index: 0,
					codec_type: "video",
					codec_name: "mpeg4",
					pix_fmt: "yuv420p",
				},
				{
					index: 1,
					codec_type: "audio",
					codec_name: "aac",
					channels: 2,
				},
			],
		});
		expect(info?.canCopyVideo).toBe(false);
		expect(info?.videoCodec).toBe("avc1.640029");
		expect(info?.audioTracks[0]?.copy).toBe(true);
	});

	it("skips attached cover-art streams and handles forceVideoTranscode", () => {
		const info = buildProbeInfo(
			{
				format: { duration: "120" },
				streams: [
					{
						index: 0,
						codec_type: "video",
						codec_name: "mjpeg",
						disposition: { attached_pic: 1 },
					},
					{
						index: 1,
						codec_type: "video",
						codec_name: "h264",
						pix_fmt: "yuv420p",
					},
				],
			},
			{ forceVideoTranscode: true },
		);
		expect(info?.videoStreamIndex).toBe(1);
		expect(info?.canCopyVideo).toBe(false);
		expect(info?.mime).toBe('video/mp4; codecs="avc1.640029"');
	});
});

describe("buildFfmpegArgs", () => {
	it("includes -ss before -i and fragmented MP4 flags", () => {
		const info = buildProbeInfo({
			format: { duration: "100" },
			streams: [
				{
					index: 0,
					codec_type: "video",
					codec_name: "h264",
					pix_fmt: "yuv420p",
				},
				{ index: 1, codec_type: "audio", codec_name: "ac3", channels: 6 },
			],
		});
		if (!info) {
			throw new Error("expected probe info");
		}
		const args = buildFfmpegArgs({
			url: "https://example.test/video.mkv",
			info,
			audioIndex: 0,
			start: 120.5,
		});
		const ssIdx = args.indexOf("-ss");
		const iIdx = args.indexOf("-i");
		expect(ssIdx).toBeGreaterThan(-1);
		expect(ssIdx).toBeLessThan(iIdx);
		expect(args[ssIdx + 1]).toBe("120.500");
		expect(args).toContain("-c:v");
		expect(args).toContain("copy");
		expect(args).toContain("-c:a");
		expect(args).toContain("aac");
		expect(args).toContain("frag_keyframe+empty_moov+default_base_moof");
	});
});

describe("resolveServerTranscodeEnabled", () => {
	it("stays disabled when NUVIO_SERVER_TRANSCODE is false even if ffmpeg exists", () => {
		const warn = vi.fn();
		const hasBinaries = vi.fn(() => true);
		expect(resolveServerTranscodeEnabled(false, { warn }, hasBinaries)).toBe(
			false,
		);
		expect(hasBinaries).not.toHaveBeenCalled();
		expect(warn).not.toHaveBeenCalled();
	});

	it("warns and disables transcoding when enabled without ffmpeg/ffprobe on PATH", () => {
		const warn = vi.fn();
		expect(resolveServerTranscodeEnabled(true, { warn }, () => false)).toBe(
			false,
		);
		expect(warn).toHaveBeenCalledOnce();
	});

	it("enables transcoding when NUVIO_SERVER_TRANSCODE is true and binaries exist", () => {
		const warn = vi.fn();
		expect(resolveServerTranscodeEnabled(true, { warn }, () => true)).toBe(
			true,
		);
		expect(warn).not.toHaveBeenCalled();
	});
});
