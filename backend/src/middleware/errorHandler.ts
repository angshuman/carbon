import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors';
import { env } from '../config/env';

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (err instanceof ZodError) {
    const details = err.flatten();
    const fieldMsgs = Object.entries(details.fieldErrors).flatMap(([key, msgs]) =>
      (msgs ?? []).map((msg) => `${key}: ${msg}`)
    );
    const formMsgs = details.formErrors ?? [];
    const error =
      [...fieldMsgs, ...formMsgs].join('; ') || 'Validation failed';
    res.status(400).json({
      error,
      code: 'VALIDATION_ERROR',
      details,
    });
    return;
  }

  console.error(err);
  res.status(500).json({
    error: env.isDev && err instanceof Error ? err.message : 'Internal server error',
    code: 'INTERNAL_ERROR',
  });
}
