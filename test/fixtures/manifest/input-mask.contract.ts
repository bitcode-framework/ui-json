import type { MaskOptions } from './shared-types.ts';

/**
 * Contract for the acme/input-mask native component.
 */
export interface InputMaskContract {
  /** Input name bound to the form field. */
  name: string;
  /** Current input value (bindable). */
  value?: string | undefined;
  /** Mask pattern, for example `000-000`. */
  mask: string;
  /** Disables the input. */
  disabled?: boolean;
  /** Imported options type: unresolved locally, mapped to any. */
  options?: MaskOptions;
  /** Lookup keys. */
  tags?: string[];
  /** Authoring form of the mask. */
  mode?: 'typed' | 'compact';
  /** Fired whenever the masked value changes. */
  onInput?: (value: string, valid: boolean) => void;
  /** Fired when the input is cleared. */
  onReset?: () => void;
  /** Fired with an unnamed payload parameter. */
  onError?: (Error) => void;
}

export interface UnusedHelper {
  ignored: number;
}
