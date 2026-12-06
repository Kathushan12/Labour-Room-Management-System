import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import type { ObservationIntervals } from '@lrms/shared';
import type { Bed } from './Bed.js';
import type { Admission } from './Admission.js';

@Entity('wards')
export class Ward {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'varchar', length: 20, unique: true })
  @Index('idx_wards_code')
  code!: string;

  @Column({ name: 'total_physical_beds', type: 'integer', default: 7 })
  totalPhysicalBeds!: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({ name: 'alert_timeout_seconds', type: 'integer', default: 180 })
  alertTimeoutSeconds!: number;

  // NUMERIC comes back from pg as a string; ward.dto converts it.
  @Column({
    name: 'glucose_highlight_low_mmol_l',
    type: 'numeric',
    precision: 4,
    scale: 1,
    nullable: true,
  })
  glucoseHighlightLowMmolL!: string | number | null;

  @Column({
    name: 'glucose_highlight_high_mmol_l',
    type: 'numeric',
    precision: 4,
    scale: 1,
    nullable: true,
  })
  glucoseHighlightHighMmolL!: string | number | null;

  @Column({ name: 'observation_intervals', type: 'jsonb', default: () => "'{}'::jsonb" })
  observationIntervals!: ObservationIntervals;

  @Column({ name: 'observation_settings_note', type: 'varchar', length: 200, nullable: true })
  observationSettingsNote!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @OneToMany('Bed', 'ward')
  beds!: Bed[];

  @OneToMany('Admission', 'ward')
  admissions!: Admission[];
}
