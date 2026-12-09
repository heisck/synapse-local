"use client";

import { Component, type ReactNode } from "react";

/**
 * Keeps one broken widget (or one broken part of it) from taking the page down. `data-widget-error` carries the cause
 * to the page measurement, so the model hears what broke and can fix it.
 */
export class WidgetErrorBoundary extends Component<{ label: string; children: ReactNode; resetKey?: string; fallbackText?: string }, { error: string | null }> {
  state = { error: null as string | null };
  /** New props (learner input or control_element changed the state) get another try instead of a stuck error. */
  componentDidUpdate(previous: { resetKey?: string }) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  componentDidCatch(error: unknown) {
    console.error("[Widget] render failed", { label: this.props.label, error });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const note = <WidgetErrorNote cause={`${this.props.label} failed to draw: ${this.state.error.slice(0, 300)}`} />;
    // The box's words still reach the learner while the model fixes it.
    return this.props.fallbackText ? <div className="space-y-2">{note}<p data-box-text="" className="text-sm whitespace-pre-wrap">{this.props.fallbackText}</p></div> : note;
  }
}

/** A widget problem shown in the box and passed to the model through the measurement. */
export const WidgetErrorNote = ({ cause }: { cause: string }) => <p role="alert" data-widget-error={cause} className="text-sm text-destructive">{cause}</p>;
