// Colours of the instruction pictures, matched to the GraviTrax pieces and the
// way the set manuals draw them: white pieces with grey shading and dark
// outlines, light grey base plates with white and lime green hex cells, grey
// large and near-black small stackers, lime green Power and accent parts,
// pale see-through clear layers and grey rails.

export const STYLE = {
  background: 0xffffff,
  piece: 0xffffff,
  /** Pieces from earlier steps are drawn paler, so the new ones stand out. */
  ghostMix: 0.62,
  green: 0x8dc63f,
  greenDark: 0x5f9a26,
  plate: 0xd2d6d8,
  plateCell: 0xf7f8f8,
  plateAccent: 0xa6d05c,
  stackerLarge: 0xb9bfc3,
  stackerSmall: 0x50575c,
  clear: 0xcbe4f5,
  rail: 0xaab1b5,
  railDark: 0x8a9296,
  marble: 0xc9ced2,
  wall: 0xe8eaeb,
  outline: 0x3a4043,
  ghostOutline: 0xb3b9bc,
  badgeInk: '#1d2225',
  badgeFill: '#ffffff'
} as const;

/** Lime green pieces of the Power sets, and the green parts in white ones. */
export const GREEN_KINDS = new Set(['Drop', 'Catch', 'Splash', 'BasicClosed']);
