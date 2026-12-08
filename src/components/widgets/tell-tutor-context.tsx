"use client";

import { createContext, useContext } from "react";

/** Lets a component inside a box (a finished quiz) tell the tutor what the learner did; the box adds its id. */
export const TellTutorContext = createContext<(message: string) => void>(() => {});
export const useTellTutor = () => useContext(TellTutorContext);
