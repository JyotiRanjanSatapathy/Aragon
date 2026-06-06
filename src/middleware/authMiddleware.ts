import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

import { config } from '../config/env';

function getBearerToken(request: Request): string | null {
  const authorizationHeader = request.headers.authorization;

  if (!authorizationHeader?.startsWith('Bearer ')) {
    return null;
  }

  return authorizationHeader.slice('Bearer '.length).trim();
}

export function authMiddleware(request: Request, response: Response, next: NextFunction): void {
  const token = getBearerToken(request);

  if (!token) {
    response.status(401).json({ message: 'Unauthorized' });
    return;
  }

  try {
    request.authUser = jwt.verify(token, config.JWT_SECRET);
    next();
  } catch {
    response.status(401).json({ message: 'Invalid or expired token' });
  }
}