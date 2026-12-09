import { sharkIcon } from "./shark-icon";

// The icon iPhones and iPads use for a home screen bookmark.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return sharkIcon(size.width, { round: false });
}
