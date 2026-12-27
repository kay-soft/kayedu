import { cache } from "react";

import { prisma } from "@/lib/db/client";
import { openRecordQuestions, type PhoneQuestion } from "@/lib/db/phone-questions";

/**
 * What the signed-in person is asked right now ("is this you?", GO3; "is this
 * your child?", GO3B), once per request: the bell, the home page's card and the questions page share one read.
 */
export const myPhoneQuestions = cache((userId: string): Promise<PhoneQuestion[]> => openRecordQuestions(prisma, userId));
