// Joins the filmed trailer clips (web/video/clip-*.webm, from trailer.mjs) into one captioned MP4
// that plays everywhere (iPhone included), plus a poster picture. Needs ffmpeg:
//   FFMPEG=path/to/ffmpeg node tools/art/trailer-join.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ffmpeg = process.env.FFMPEG || "ffmpeg";
const dir = resolve("web/video");
const clips = JSON.parse(readFileSync(join(dir, "trailer.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "trailer-"));
/** A Windows path written the way ffmpeg filters want it (forward slashes, the drive colon escaped). */
const ffPath = (p) => p.split(String.fromCharCode(92)).join("/").replace(":", String.fromCharCode(92) + ":");
const font = ffPath("C:/Windows/Fonts/georgiab.ttf");
const SECONDS = 4;
const args = [];
const parts = [];
clips.forEach((c, i) => {
  args.push("-i", join(dir, c.src.split("/").pop()));
  const cap = ffPath(join(tmp, `cap${i}.txt`));
  const tag = ffPath(join(tmp, `tag${i}.txt`));
  writeFileSync(join(tmp, `cap${i}.txt`), c.caption);
  writeFileSync(join(tmp, `tag${i}.txt`), c.view === "2d" ? "2D VIEW" : "3D VIEW");
  parts.push(
    `[${i}:v]fps=30,scale=1280:720,setsar=1,trim=duration=${SECONDS},setpts=PTS-STARTPTS,` +
      `drawtext=fontfile='${font}':textfile='${cap}':fontcolor=0xfff1cf:fontsize=36:box=1:boxcolor=0x1b1611@0.62:boxborderw=16:x=(w-tw)/2:y=h-th-56,` +
      `drawtext=fontfile='${font}':textfile='${tag}':fontcolor=0x1b1611:fontsize=20:box=1:boxcolor=0xe8b440@0.95:boxborderw=8:x=28:y=28,` +
      `fade=t=in:st=0:d=0.3,fade=t=out:st=${SECONDS - 0.35}:d=0.35[v${i}]`,
  );
});
const filter = `${parts.join(";")};${clips.map((_, i) => `[v${i}]`).join("")}concat=n=${clips.length}:v=1:a=0[out]`;
const mp4 = join(dir, "trailer.mp4");
execFileSync(ffmpeg, ["-y", "-loglevel", "error", ...args, "-filter_complex", filter, "-map", "[out]", "-c:v", "libx264", "-preset", "slow", "-crf", "26", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4], { stdio: "inherit" });
execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-ss", "1.5", "-i", mp4, "-frames:v", "1", "-q:v", "4", join(dir, "trailer-poster.jpg")], { stdio: "inherit" });
rmSync(tmp, { recursive: true, force: true });
console.log("wrote", mp4);
