// The subset of the official DSH UI primitives this plugin renders with.
// Components are injected from the host's shared primitives package so the
// plugin follows DSH tokens and interaction states instead of re-styling
// native controls.
export interface UiPrimitives {
  Button: unknown
  Input: unknown
  Switch: unknown
  SegmentedControl: unknown
  Menu: unknown
  Tag: unknown
  StateDot: unknown
  Checkbox: unknown
}
