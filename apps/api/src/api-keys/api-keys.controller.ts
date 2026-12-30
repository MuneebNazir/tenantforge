import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import {
  type ApiKey,
  type CreateApiKeyInput,
  createApiKeySchema,
  idSchema,
  type IssuedApiKey,
  type RotateApiKeyInput,
  rotateApiKeySchema,
} from '@tenantforge/shared';
import { RequirePermission } from '../context/access.js';
import { ApiKeysService } from './api-keys.service.js';

@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @RequirePermission('api_keys:read')
  @Get()
  async list(): Promise<{ apiKeys: ApiKey[] }> {
    return { apiKeys: await this.apiKeys.list() };
  }

  @RequirePermission('api_keys:create')
  @Post()
  @Header('Cache-Control', 'no-store')
  create(@Body({ schema: createApiKeySchema }) body: CreateApiKeyInput): Promise<IssuedApiKey> {
    return this.apiKeys.create(body);
  }

  @RequirePermission('api_keys:rotate')
  @Post(':id/rotate')
  @Header('Cache-Control', 'no-store')
  rotate(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: rotateApiKeySchema }) body: RotateApiKeyInput,
  ): Promise<IssuedApiKey> {
    return this.apiKeys.rotate(id, body);
  }

  @RequirePermission('api_keys:revoke')
  @Delete(':id')
  @HttpCode(204)
  revoke(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    return this.apiKeys.revoke(id);
  }
}
