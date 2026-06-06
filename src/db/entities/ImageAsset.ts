import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from './User';

export enum ImageStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  ACCEPTED = 'accepted',
  REJECTED = 'rejected',
  FAILED = 'failed',
}

export enum ImageFormat {
  JPEG = 'jpeg',
  PNG = 'png',
  HEIC = 'heic',
}

@Entity({ name: 'images' })
@Index('idx_images_status_created_at', ['status', 'createdAt'])
@Index('idx_images_phash', ['pHash'])
@Index('idx_images_user_id', ['userId'])
export class ImageAsset {
  @PrimaryColumn({ type: 'uuid', default: () => 'gen_random_uuid()' })
  id!: string;

  @Column({ type: 'uuid', nullable: true })
  userId!: string | null;

  @ManyToOne(() => User, (user) => user.images, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({ name: 'userId' })
  user!: User | null;

  @Column({ type: 'varchar', length: 512 })
  originalKey!: string;

  @Column({ type: 'varchar', length: 512, nullable: true })
  processedKey!: string | null;

  @Column({ type: 'varchar', length: 255 })
  originalFilename!: string;

  @Column({ type: 'varchar', length: 64 })
  mimeType!: string;

  @Column({ type: 'enum', enum: ImageFormat })
  format!: ImageFormat;

  @Column({ type: 'bigint' })
  sizeBytes!: string;

  @Column({ type: 'int', nullable: true })
  width!: number | null;

  @Column({ type: 'int', nullable: true })
  height!: number | null;

  @Column({ type: 'enum', enum: ImageStatus, default: ImageStatus.PENDING })
  status!: ImageStatus;

  @Column({ type: 'varchar', length: 256, nullable: true })
  pHash!: string | null;

  @Column({ type: 'float', nullable: true })
  blurScore!: number | null;

  @Column({ type: 'int', nullable: true })
  faceCount!: number | null;

  @Column({ type: 'float', nullable: true })
  minFaceAreaRatio!: number | null;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  rejectionReasons!: string[];

  @Column({ type: 'text', nullable: true })
  errorMessage!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  processedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
