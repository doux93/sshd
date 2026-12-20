import { maxInputBytes } from "../ws/protocol";

// xterm can wrap the text in ESC[200~ and ESC[201~. Reserve both markers
// even if the application changes modes while the preview is open.
const budget = maxInputBytes - 12;
export const pasteSizeWarning = "粘贴内容过大，请分段粘贴或通过文件面板上传。";
export function pasteTooLarge(text: string) {
  // A UTF-16 code unit encodes to at most three bytes. Avoid allocating
  // another buffer on each keystroke for normal drafts.
  return (
    text.length > budget ||
    (text.length * 3 > budget && new TextEncoder().encode(text).length > budget)
  );
}
