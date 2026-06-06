import { Router } from 'express';

import { healthRouter } from './health';
import { imagesRouter } from './images';

const router = Router();

router.use(healthRouter);
router.use(imagesRouter);

export { router };