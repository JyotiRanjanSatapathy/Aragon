import { config } from '../../config/env';
import { ImageProcessorQueue } from './imageProcessorQueue';

export const imageQueue = new ImageProcessorQueue(config.IMAGE_WORKER_CONCURRENCY);
