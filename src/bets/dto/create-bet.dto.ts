import { IsInt, IsISO8601, IsNotEmpty, IsString, Min } from 'class-validator';

export class CreateBetDto {
  @IsString()
  @IsNotEmpty()
  externalBetId!: string;

  @IsString()
  @IsNotEmpty()
  playerId!: string;

  // cents
  @IsInt()
  @Min(1)
  amount!: number;

  @IsString()
  @IsNotEmpty()
  currency!: string;

  @IsISO8601()
  createdAt!: string;
}
