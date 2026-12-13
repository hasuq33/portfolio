import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import mongoose, { Connection } from 'mongoose';
import type { CrmLead } from './schemas/crm-lead.schema';
import { JwtService } from '@nestjs/jwt';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { validationExceptionFactory } from '../common/validation-exception.factory';

// Opt-in real MongoDB test. The configured application database is never used for writes.
const describeMongo = process.env.CRM_TEST_MONGO_URI ? describe : describe.skip;
describeMongo(
  'CRM HTTP integration with real MongoDB and JWT/group guards',
  () => {
    let app: INestApplication, connection: Connection;
    const dbName = 'codex_crm_test_' + randomUUID().replaceAll('-', '');
    let a: any,
      b: any,
      admin: any,
      reader: any,
      foreign: any,
      mixed: any,
      seller: any;
    let adminCookie: string,
      readerCookie: string,
      foreignCookie: string,
      mixedCookie: string,
      sellerCookie: string;
    let leadId: string, firstStageId: string;
    const token = (user: any) =>
      'access_token=' +
      app.get(JwtService).sign(
        {
          sub: String(user._id),
          login: user.login,
          sid: 'integration',
          jti: randomUUID(),
          ver: 0,
          type: 'access',
        },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '10m' },
      );
    const post = (url: string, data: object, cookie = adminCookie) =>
      request(app.getHttpServer()).post(url).set('Cookie', cookie).send(data);
    const put = (id: string, data: object, cookie = adminCookie) =>
      request(app.getHttpServer())
        .put('/api/CrmLead/' + id)
        .set('Cookie', cookie)
        .send(data);

    beforeAll(async () => {
      process.env.NODE_ENV = 'test';
      process.env.SEED_DEMO_USER = 'false';
      process.env.JWT_ACCESS_SECRET =
        'crm-test-access-secret-at-least-32-characters';
      process.env.JWT_REFRESH_SECRET =
        'crm-test-refresh-secret-at-least-32-characters';
      process.env.ALLOWED_URL = 'http://localhost:3000';
      process.env.MONGODB_URI = process.env.CRM_TEST_MONGO_URI;
      connection = await mongoose
        .createConnection(process.env.CRM_TEST_MONGO_URI!, {
          dbName,
          serverSelectionTimeoutMS: 5000,
        })
        .asPromise();
      const { AppModule } =
        require('../app.module') as typeof import('../app.module');
      const module = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(getConnectionToken())
        .useValue(connection)
        .compile();
      app = module.createNestApplication({ logger: false });
      app.use(cookieParser());
      app.useGlobalPipes(
        new ValidationPipe({
          whitelist: true,
          forbidNonWhitelisted: true,
          transform: true,
          exceptionFactory: validationExceptionFactory,
        }),
      );
      await app.init();
      await Promise.all(
        Object.values(connection.models).map((model) => model.init()),
      );
      a = await connection
        .model('Company')
        .create({ name: 'CRM Test A', code: 'CRM_TEST_A' });
      b = await connection
        .model('Company')
        .create({ name: 'CRM Test B', code: 'CRM_TEST_B' });
      const group = async (name: string, companies: any[], write: boolean) =>
        connection.model('Group').create({
          name,
          companyIds: companies.map((c) => c._id),
          menuItemIds: ['crm'],
          modelAccess: [
            {
              model: 'leads',
              read: true,
              create: write,
              write,
              delete: write,
            },
          ],
        });
      const ga = await group('Administrator', [a], true),
        gb = await group('Writer B', [b], true),
        gr = await group('Reader A', [a], false),
        rb = await group('Reader B', [b], false),
        writer = await group('Salesperson A', [a], true);
      const user = async (name: string, companies: any[], groups: any[]) =>
        connection.model('User').create({
          name,
          login: name,
          email: name + '@example.test',
          password: 'not-used-for-authentication',
          companyIds: companies.map((c) => c._id),
          groupIds: groups.map((g) => g._id),
          status: 'active',
        });
      admin = await user('crmadmin', [a], [ga]);
      reader = await user('crmreader', [a], [gr]);
      foreign = await user('crmforeign', [b], [gb]);
      mixed = await user('crmmixed', [a, b], [ga, rb]);
      seller = await user('crmseller', [a], [writer]);
      adminCookie = token(admin);
      readerCookie = token(reader);
      foreignCookie = token(foreign);
      mixedCookie = token(mixed);
      sellerCookie = token(seller);
    }, 60000);
    afterAll(async () => {
      if (connection?.readyState === 1) {
        if (
          connection.name !== dbName ||
          !/^codex_crm_test_[a-f0-9]{32}$/.test(connection.name)
        )
          throw new Error(
            'Refusing cleanup outside the isolated CRM test database.',
          );
        await connection.dropDatabase();
      }
      if (app) await app.close();
      else if (connection) await connection.close();
    }, 30000);

    it('starts the complete backend and rejects unauthenticated CRM access', async () => {
      expect(
        (
          await request(app.getHttpServer())
            .post('/api/CrmLead/search')
            .send({})
        ).status,
      ).toBe(401);
    });
    it('rejects conversion with an inherited inactive assignee and allows correcting it', async () => {
      const lead = await post('/api/CrmLead', {
        name: 'Qualification with an inactive salesperson',
        companyId: String(a._id),
        userId: String(seller._id),
      }).expect(201);
      const users = connection.model('User');
      await users.updateOne({ _id: seller._id }, { status: 'inactive' });
      try {
        const url = `/crm/leads/${lead.body._id}/convert`;
        const rejected = await post(url, {});
        expect(rejected.status).toBe(400);
        expect(rejected.body.errors).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ field: 'userId' }),
          ]),
        );
        expect(
          (await post('/api/CrmLead/read', { id: lead.body._id })).body.type,
        ).toBe('lead');
        const converted = await post(url, { userId: String(admin._id) }).expect(
          201,
        );
        expect(converted.body).toMatchObject({
          _id: lead.body._id,
          type: 'opportunity',
          userId: String(admin._id),
        });
      } finally {
        await users.updateOne({ _id: seller._id }, { status: 'active' });
        await connection.model('CrmLead').deleteOne({ _id: lead.body._id });
        await connection.model('CrmStage').deleteMany({ companyId: a._id });
      }
    });
    it('shows default columns on first pipeline load for an authorized reader', async () => {
      const stages = connection.model('CrmStage');
      expect(await stages.countDocuments({ companyId: b._id })).toBe(0);
      const load = () =>
        post('/crm/pipeline/search', {}, mixedCookie).set(
          'X-Company-Id',
          String(b._id),
        );
      const boards = await Promise.all([
        load().expect(201),
        load().expect(201),
      ]);
      for (const { body } of boards) {
        expect(
          body.stages.map((stage: { name: string }) => stage.name),
        ).toEqual(['New', 'Qualified', 'Proposal', 'Negotiation', 'Won']);
        expect(
          body.stages.every((stage: { count: number }) => stage.count === 0),
        ).toBe(true);
        expect(body.stages[4].fold).toBe(true);
        expect(body.canCreateStage).toBe(false);
      }
      expect(await stages.countDocuments({ companyId: b._id })).toBe(5);
    });
    it('creates a lead and seeds company stages once', async () => {
      const created = await post('/api/CrmLead', {
        name: 'ERP requirement',
        companyId: String(a._id),
        contactName: 'Jane',
        email: 'jane@example.test',
        userId: String(admin._id),
        priority: 'high',
        source: 'Custom channel',
        description: 'Preserve notes',
      });
      expect(created.status).toBe(201);
      leadId = created.body._id;
      expect(created.body).toMatchObject({
        type: 'lead',
        status: 'open',
        expectedRevenue: 0,
        probability: 0,
      });
      expect(
        await connection.model('CrmStage').countDocuments({ companyId: a._id }),
      ).toBe(5);
      const stages = await post('/api/CrmStage/search', {
        order: 'sequence asc',
      });
      firstStageId = stages.body[0]._id;
      await post('/api/CrmLead', {
        name: 'Second requirement',
        companyId: String(a._id),
      }).expect(201);
      expect(
        await connection.model('CrmStage').countDocuments({ companyId: a._id }),
      ).toBe(5);
    });
    it('rejects field errors and client-written business state/audit fields', async () => {
      for (const data of [
        { name: '  ' },
        { email: 'wrong' },
        { probability: 101 },
        { probability: -1 },
        { expectedRevenue: -1 },
        { priority: 'urgent' },
        { type: 'won' },
        { companyId: 'bad-id' },
        { userId: 'bad-id' },
        { status: 'won' },
        { convertedBy: String(admin._id) },
        { dateClosed: '2026-01-01' },
        { tagIds: [{}] },
      ]) {
        const result = await post('/api/CrmLead', {
          name: 'Invalid',
          companyId: String(a._id),
          ...data,
        });
        expect(result.status).toBe(400);
      }
      for (const data of [
        { type: 'opportunity' },
        { status: 'lost' },
        { name: null },
        { probability: null },
      ])
        expect((await put(leadId, data)).status).toBe(400);
    });
    it('enforces company scope for create/read/search/update/delete/conversion', async () => {
      await post('/api/CrmLead', {
        name: 'Forbidden',
        companyId: String(b._id),
      }).expect(403);
      await post('/api/CrmLead/read', { id: leadId }, foreignCookie).expect(
        404,
      );
      const search = await post(
        '/api/CrmLead/search',
        { withCount: true, domain: [['_id', '=', leadId]] },
        foreignCookie,
      ).expect(201);
      expect(search.body.total).toBe(0);
      await put(leadId, { name: 'Forbidden' }, foreignCookie).expect(404);
      await post('/crm/leads/' + leadId + '/convert', {}, foreignCookie).expect(
        404,
      );
      await request(app.getHttpServer())
        .delete('/api/CrmLead/' + leadId)
        .set('Cookie', foreignCookie)
        .expect(404);
      await post('/api/CrmLead/search', {})
        .set('X-Company-Id', String(b._id))
        .expect(403);
    });
    it('prevents unioned group permissions from leaking writes across companies', async () => {
      const record = await post(
        '/api/CrmLead',
        { name: 'Company B lead', companyId: String(b._id) },
        foreignCookie,
      ).expect(201);
      await post(
        '/api/CrmLead/read',
        { id: record.body._id },
        mixedCookie,
      ).expect(404);
      // Fixture: the record is assigned to a user who can read B but only write A.
      await connection
        .model('CrmLead')
        .updateOne({ _id: record.body._id }, { userId: mixed._id });
      const visible = await post(
        '/api/CrmLead/read',
        { id: record.body._id },
        mixedCookie,
      ).expect(201);
      expect(visible.body._access.write).toBe(false);
      await put(
        record.body._id,
        { name: 'Forbidden write' },
        mixedCookie,
      ).expect(404);
      await post(
        '/crm/leads/' + record.body._id + '/convert',
        {},
        mixedCookie,
      ).expect(404);
    });
    it('read-only users can view their own leads but cannot create, edit, convert or delete', async () => {
      const owned = await post('/api/CrmLead', {
        name: 'Lead assigned to read-only user',
        companyId: String(a._id),
        userId: String(reader._id),
      }).expect(201);
      const ownedId = owned.body._id;
      await post('/api/CrmLead/read', { id: ownedId }, readerCookie).expect(
        201,
      );
      await post('/api/CrmLead/read', { id: leadId }, readerCookie).expect(404);
      await post(
        '/api/CrmLead',
        { name: 'No', companyId: String(a._id) },
        readerCookie,
      ).expect(403);
      await put(ownedId, { name: 'No' }, readerCookie).expect(403);
      await post('/crm/leads/' + ownedId + '/convert', {}, readerCookie).expect(
        403,
      );
      await request(app.getHttpServer())
        .delete('/api/CrmLead/' + ownedId)
        .set('Cookie', readerCookie)
        .expect(403);
    });
    it('validates relations and supports proper tags', async () => {
      const tag = await post('/api/CrmTag', {
        name: 'ERP',
        companyId: String(a._id),
        color: '#2563eb',
      }).expect(201);
      await put(leadId, { tagIds: [tag.body._id] }).expect(200);
      await put(leadId, { userId: String(foreign._id) }).expect(400);
      const other = await post(
        '/api/CrmTag',
        { name: 'Private', companyId: String(b._id) },
        foreignCookie,
      ).expect(201);
      await put(leadId, { tagIds: [other.body._id] }).expect(400);
      const otherStage = await connection
        .model('CrmStage')
        .findOne({ companyId: b._id });
      await put(leadId, { stageId: String(otherStage._id) }).expect(400);
      await post('/api/CrmTag', {
        name: 'ERP',
        companyId: String(a._id),
      }).expect(409);
    });
    it('casts the exact widget company domain and returns tag display colors', async () => {
      for (const model of ['CrmLead', 'CrmStage', 'CrmTag'])
        expect(connection.model(model).schema.path('companyId').instance).toBe(
          'ObjectId',
        );
      const result = await post('/api/CrmTag/search', {
        fields: ['_id', 'name', 'color'],
        domain: [['companyId', '=', String(a._id)]],
        search: { query: 'ERP', fields: ['name'] },
        limit: 100,
        offset: 0,
        order: 'name asc',
      })
        .set('X-Company-Id', String(a._id))
        .expect(201);
      expect(result.body).toHaveLength(1);
      expect(result.body[0]).toMatchObject({ name: 'ERP', color: '#2563eb' });
      expect(result.body[0].companyId).toBeUndefined();
      const denied = await post('/api/CrmTag/search', {
        domain: [['companyId', '=', String(b._id)]],
      }).expect(201);
      expect(denied.body).toEqual([]);
    });
    it('persists three tag IDs and removal on both leads and opportunities', async () => {
      const ids: string[] = [];
      for (const name of ['First tag', 'Second tag', 'Third tag'])
        ids.push(
          (
            await post('/api/CrmTag', {
              name,
              companyId: String(a._id),
            }).expect(201)
          ).body._id,
        );
      for (const type of ['lead', 'opportunity']) {
        const created = await post('/api/CrmLead', {
          name: 'Tag persistence ' + type,
          type,
          companyId: String(a._id),
          tagIds: ids,
        }).expect(201);
        const read = await post('/api/CrmLead/read', {
          id: created.body._id,
        }).expect(201);
        expect(read.body.tagIds).toEqual(ids);
        const stored = await connection.model('CrmLead').collection.findOne({
          _id: new mongoose.Types.ObjectId(created.body._id),
        });
        expect(
          stored!.tagIds.every(
            (id: unknown) => id instanceof mongoose.Types.ObjectId,
          ),
        ).toBe(true);
        await put(created.body._id, { tagIds: [ids[0], ids[2]] }).expect(200);
        const updated = await post('/api/CrmLead/read', {
          id: created.body._id,
        }).expect(201);
        expect(updated.body.tagIds).toEqual([ids[0], ids[2]]);
        const display = await post('/api/CrmTag/search', {
          fields: ['_id', 'name', 'color'],
          domain: [
            ['companyId', '=', String(a._id)],
            ['_id', 'in', updated.body.tagIds],
          ],
        }).expect(201);
        expect(display.body.map((record: any) => record.name).sort()).toEqual([
          'First tag',
          'Third tag',
        ]);
      }
    });
    it('protects case-insensitive tag uniqueness and enforces company-specific creation permissions', async () => {
      const raced = await Promise.all(
        ['Concurrent', 'concurrent'].map((name) =>
          post('/api/CrmTag', { name, companyId: String(a._id), color: '' }),
        ),
      );
      expect(raced.map((result) => result.status).sort()).toEqual([201, 409]);
      const colored = await post('/api/CrmTag', {
        name: 'Color editing',
        companyId: String(a._id),
        color: '#3b82f6',
      }).expect(201);
      await request(app.getHttpServer())
        .put('/api/CrmTag/' + colored.body._id)
        .set('Cookie', adminCookie)
        .send({ color: '' })
        .expect(200);
      expect(
        (await post('/api/CrmTag/read', { id: colored.body._id }).expect(201))
          .body.color,
      ).toBe('');
      await post('/api/CrmTag', {
        name: 'erp',
        companyId: String(a._id),
      }).expect(409);
      await post(
        '/api/CrmTag',
        { name: 'erp', companyId: String(b._id) },
        foreignCookie,
      ).expect(201);
      await post(
        '/api/CrmTag',
        { name: 'Not allowed', companyId: String(a._id) },
        readerCookie,
      ).expect(403);
      await post('/api/CrmTag', {
        name: 'Invalid color',
        companyId: String(a._id),
        color: 'bg-blue-500',
      }).expect(400);
      expect(
        (
          await post('/api/CrmTag/access', {}, readerCookie)
            .set('X-Company-Id', String(a._id))
            .expect(201)
        ).body.create,
      ).toBe(false);
      expect(
        (
          await post('/api/CrmTag/access', {}, mixedCookie)
            .set('X-Company-Id', String(a._id))
            .expect(201)
        ).body.create,
      ).toBe(true);
      expect(
        (
          await post('/api/CrmTag/access', {}, mixedCookie)
            .set('X-Company-Id', String(b._id))
            .expect(201)
        ).body.create,
      ).toBe(false);
      await post('/api/CrmTag/access', {})
        .set('X-Company-Id', String(b._id))
        .expect(403);
    });
    it('converts in place exactly once under concurrent requests and preserves details', async () => {
      await connection
        .model('CrmStage')
        .updateOne(
          { _id: firstStageId },
          { $set: { name: 'Renamed first stage', sequence: 2 } },
        );
      const before = await connection
        .model('CrmLead')
        .findById(leadId)
        .lean<any>();
      const results = await Promise.all([
        post('/crm/leads/' + leadId + '/convert', {}),
        post('/crm/leads/' + leadId + '/convert', {}),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const converted = results.find((r) => r.status === 201)!.body;
      expect(converted).toMatchObject({
        _id: leadId,
        type: 'opportunity',
        status: 'open',
        stageId: firstStageId,
        convertedBy: String(admin._id),
        description: 'Preserve notes',
        source: 'Custom channel',
      });
      expect(converted.createdAt).toBe(before.createdAt.toISOString());
      expect(converted.tagIds.map(String)).toEqual(before.tagIds.map(String));
      expect(converted.history).toEqual([
        ...before.history,
        expect.objectContaining({
          event: 'conversion',
          by: String(admin._id),
          stageId: firstStageId,
        }),
      ]);
      expect(converted.email).toBe(before.email);
      expect(converted.contactName).toBe(before.contactName);
      expect(
        await connection.model('CrmLead').countDocuments({ _id: leadId }),
      ).toBe(1);
      await post('/crm/leads/' + leadId + '/convert', {}).expect(409);
    });
    it('supports stage-only updates and rejects inactive targets', async () => {
      const next = await connection
        .model('CrmStage')
        .findOne({ companyId: a._id, sequence: 20 });
      await put(leadId, { stageId: String(next._id) }).expect(200);
      await connection
        .model('CrmStage')
        .updateOne({ _id: firstStageId }, { $set: { active: false } });
      await put(leadId, { stageId: firstStageId }).expect(400);
    });
    it('marks lost/won and reopens without changing type, preserving the lost reason', async () => {
      await post(
        '/crm/opportunities/' + leadId + '/status',
        { status: 'lost', lostReason: 'No budget' },
        readerCookie,
      ).expect(403);
      const lost = await post('/crm/opportunities/' + leadId + '/status', {
        status: 'lost',
        lostReason: 'No budget',
      }).expect(201);
      expect(lost.body).toMatchObject({
        status: 'lost',
        type: 'opportunity',
        lostReason: 'No budget',
      });
      expect(lost.body.dateClosed).toBeTruthy();
      expect(lost.body.lostAt).toBe(lost.body.dateClosed);
      expect(lost.body.probability).toBe(0);
      await request(app.getHttpServer())
        .delete('/api/CrmLead/' + leadId)
        .set('Cookie', adminCookie)
        .expect(409);
      const hidden = await post('/api/CrmLead/search', {
        domain: [['_id', '=', leadId]],
      }).expect(201);
      expect(hidden.body).toEqual([]);
      const explicit = await post('/api/CrmLead/search', {
        domain: [
          ['_id', '=', leadId],
          ['status', '=', 'lost'],
        ],
      }).expect(201);
      expect(explicit.body[0]._id).toBe(leadId);
      await post('/crm/opportunities/' + leadId + '/status', {
        status: 'won',
      }).expect(409);
      const reopened = await post('/crm/opportunities/' + leadId + '/status', {
        status: 'open',
      }).expect(201);
      expect(reopened.body).toMatchObject({
        status: 'open',
        dateClosed: null,
        lostReason: '',
      });
      expect(reopened.body.history).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ event: 'lost', reason: 'No budget' }),
          expect.objectContaining({ event: 'reopened' }),
        ]),
      );
      const won = await post('/crm/opportunities/' + leadId + '/status', {
        status: 'won',
      }).expect(201);
      expect(won.body.status).toBe('won');
      expect(won.body.dateClosed).toBeTruthy();
      expect(won.body.wonAt).toBe(won.body.dateClosed);
      expect(won.body.probability).toBe(100);
      expect(
        (await post('/api/CrmStage/read', { id: won.body.stageId })).body.isWon,
      ).toBe(true);
    });
    it('separates lists and supports search, pagination, sorting and safe projections', async () => {
      const leads = await post('/api/CrmLead/search', {
        domain: [['type', '=', 'lead']],
        withCount: true,
        limit: 1,
        offset: 0,
        order: 'name asc',
      }).expect(201);
      expect(leads.body.records).toHaveLength(1);
      expect(leads.body.records[0].type).toBe('lead');
      const opps = await post('/api/CrmLead/search', {
        domain: [['type', '=', 'opportunity']],
        search: { query: 'Jane', fields: ['contactName'] },
        withCount: true,
      }).expect(201);
      expect(opps.body.records.map((r) => r._id)).toEqual([leadId]);
      await post('/api/CrmLead/search', {
        domain: [['companyId', '=', { $ne: null }]],
      }).expect(400);
      await post('/api/CrmLead/search', { fields: ['$where'] }).expect(400);
      const choices = await post('/crm/lookups/users/search', {
        fields: ['_id', 'name'],
      }).expect(201);
      expect(choices.body.some((r) => r._id === String(foreign._id))).toBe(
        false,
      );
      expect(choices.body.every((r) => !r.password && !r.email)).toBe(true);
    });
    it('does not let ordinary CRM archive permission grant stage management', async () => {
      const group = await connection.model('Group').create({
        name: 'Archive only',
        companyIds: [a._id],
        modelAccess: [{ model: 'leads', read: true, delete: true }],
      });
      const actor = await connection.model('User').create({
        name: 'Archive only',
        login: 'archive-only',
        email: 'archive-only@example.test',
        password: 'unused',
        companyIds: [a._id],
        groupIds: [group._id],
      });
      const cookie = token(actor);
      const stage = await connection
        .model('CrmStage')
        .findOne({ companyId: a._id, sequence: 30 });
      await request(app.getHttpServer())
        .put('/api/CrmStage/' + stage._id)
        .set('Cookie', cookie)
        .send({ active: false, name: 'Unauthorized rename' })
        .expect(403);
      await request(app.getHttpServer())
        .put('/api/CrmStage/' + stage._id)
        .set('Cookie', cookie)
        .send({ active: false })
        .expect(403);
    });
    it('keeps historical assignments when a salesperson becomes inactive', async () => {
      const salesperson = await connection.model('User').create({
        name: 'Former salesperson',
        login: 'former-salesperson',
        email: 'former-salesperson@example.test',
        password: 'unused',
        companyIds: [a._id],
        status: 'active',
      });
      await put(leadId, { userId: String(salesperson._id) }).expect(200);
      await connection
        .model('User')
        .updateOne({ _id: salesperson._id }, { $set: { status: 'inactive' } });
      const updated = await put(leadId, {
        description: 'Updated historical notes',
        userId: String(salesperson._id),
      }).expect(200);
      expect(updated.body.userId).toBe(String(salesperson._id));
      expect(updated.body.description).toBe('Updated historical notes');
      const historical = await post('/crm/lookups/users/read', {
        id: String(salesperson._id),
      }).expect(201);
      expect(historical.body.name).toBe('Former salesperson');
    });
    it('creates an opportunity directly with its first active stage and supports permitted deletion', async () => {
      const record = await post('/api/CrmLead', {
        name: 'Direct opportunity',
        type: 'opportunity',
        companyId: String(a._id),
      }).expect(201);
      expect(record.body.type).toBe('opportunity');
      expect(record.body.stageId).toBeTruthy();
      expect(record.body.stageId).not.toBe(firstStageId);
      await request(app.getHttpServer())
        .delete('/api/CrmLead/' + record.body._id)
        .set('Cookie', adminCookie)
        .expect(200);
      await post('/api/CrmLead/read', { id: record.body._id }).expect(404);
    });

    it('allows only company administrators to configure stages, with validated names and deterministic ordering', async () => {
      const companyId = String(a._id);
      const create = {
        name: 'Contract review',
        companyId,
        sequence: 99,
        color: '#6d28d9',
      };
      await post('/api/CrmStage', create, sellerCookie).expect(403);
      await post('/api/CrmStage', { ...create, name: '  ' }).expect(400);
      await post('/api/CrmStage', { ...create, color: 'purple' }).expect(400);
      const stage = (await post('/api/CrmStage', create).expect(201)).body;
      await post('/api/CrmStage', {
        ...create,
        name: 'contract review',
      }).expect(409);
      const edit = (cookie: string) =>
        request(app.getHttpServer())
          .put(`/api/CrmStage/${stage._id}`)
          .set('Cookie', cookie)
          .send({ name: 'Contract', sequence: 1 });
      await edit(sellerCookie).expect(403);
      await edit(adminCookie).expect(200);
      await post(
        '/api/CrmStage',
        { ...create, companyId: String(b._id) },
        mixedCookie,
      ).expect(403);
      const pipeline = (
        await post('/crm/pipeline/search', {})
          .set('X-Company-Id', companyId)
          .expect(201)
      ).body;
      expect(pipeline.stages[0]).toMatchObject({
        _id: stage._id,
        name: 'Contract',
        color: '#6d28d9',
      });
      const remove = (cookie: string) =>
        request(app.getHttpServer())
          .delete(`/api/CrmStage/${stage._id}`)
          .set('Cookie', cookie);
      await remove(sellerCookie).expect(403);
      await remove(adminCookie).expect(200);
    });

    it('applies ownership to CRM lists, direct IDs, aggregates and writes while allowing authorized company administrators', async () => {
      const companyId = String(a._id);
      const payload = {
        companyId,
        name: 'Board ownership check',
        type: 'opportunity',
        expectedRevenue: 12.5,
      };
      const own = (
        await post('/api/CrmLead', payload, sellerCookie).expect(201)
      ).body;
      const other = (
        await post('/api/CrmLead', {
          ...payload,
          userId: String(admin._id),
          expectedRevenue: 60,
        }).expect(201)
      ).body;
      expect(own.userId).toBe(String(seller._id));
      await post(
        '/api/CrmLead',
        { ...payload, userId: String(admin._id) },
        sellerCookie,
      ).expect(403);
      await post('/api/CrmLead/read', { id: other._id }, sellerCookie).expect(
        404,
      );
      await put(other._id, { name: 'Changed' }, sellerCookie).expect(404);
      await put(own._id, { userId: null }, sellerCookie).expect(403);
      await post(
        `/crm/opportunities/${other._id}/status`,
        { status: 'won' },
        sellerCookie,
      ).expect(404);
      await request(app.getHttpServer())
        .delete(`/api/CrmLead/${other._id}`)
        .set('Cookie', sellerCookie)
        .expect(404);
      const filter = { search: { query: payload.name, fields: ['name'] } };
      const list = (
        await post(
          '/api/CrmLead/search',
          { ...filter, withCount: true },
          sellerCookie,
        ).expect(201)
      ).body;
      expect(list.total).toBe(1);
      expect(list.records[0]._id).toBe(own._id);
      const board = (cookie: string, filters: object) =>
        post('/crm/pipeline/search', filters, cookie).set(
          'X-Company-Id',
          companyId,
        );
      const sellerBoard = (await board(sellerCookie, filter).expect(201)).body;
      expect(sellerBoard.canManage).toBe(false);
      expect(
        sellerBoard.stages.find((stage: any) => stage._id === own.stageId),
      ).toMatchObject({ count: 1, revenue: 12.5 });
      const adminBoard = (await board(adminCookie, filter).expect(201)).body;
      expect(adminBoard.canManage).toBe(true);
      expect(
        adminBoard.stages.find((stage: any) => stage._id === own.stageId),
      ).toMatchObject({ count: 2, revenue: 72.5 });
      const manipulated = await board(sellerCookie, {
        ...filter,
        domain: [['userId', '=', String(admin._id)]],
        lane: own.stageId,
      }).expect(201);
      expect(manipulated.body.records).toEqual([]);
      await board(foreignCookie, filter).expect(403);
      const stage = (
        await post('/api/CrmStage', {
          name: 'Board movement',
          companyId,
          sequence: 100,
        }).expect(201)
      ).body;
      const move = (record: any, cookie: string, destination = stage._id) =>
        post(
          `/crm/opportunities/${record._id}/stage`,
          { stageId: destination, updatedAt: record.updatedAt },
          cookie,
        ).set('X-Company-Id', companyId);
      await move(other, sellerCookie).expect(404);
      const foreignStage = await connection
        .model('CrmStage')
        .findOne({ companyId: b._id, active: true });
      await move(own, sellerCookie, String(foreignStage._id)).expect(400);
      const moved = (await move(own, sellerCookie).expect(201)).body;
      expect(moved).toMatchObject({
        stageId: stage._id,
        status: 'open',
        userId: String(seller._id),
      });
      await move(own, sellerCookie).expect(409);
      await request(app.getHttpServer())
        .delete(`/api/CrmStage/${stage._id}`)
        .set('Cookie', adminCookie)
        .expect(409);
      await request(app.getHttpServer())
        .put(`/api/CrmStage/${stage._id}`)
        .set('Cookie', adminCookie)
        .send({ active: false })
        .expect(200);
      const archived = (await board(sellerCookie, filter).expect(201)).body;
      expect(archived.fallback).toMatchObject({ count: 1, revenue: 12.5 });
      const fallback = (
        await board(sellerCookie, {
          ...filter,
          lane: null,
          order: 'priority desc',
        }).expect(201)
      ).body;
      expect(fallback.records[0]._id).toBe(own._id);
      await move(moved, sellerCookie).expect(400);
    });

    it('keeps full column totals across pages and sorts priority by rank', async () => {
      const stage = await connection
        .model('CrmStage')
        .findOne({ companyId: a._id, active: true });
      const name = 'Pipeline pagination fixture';
      await connection.model('CrmLead').insertMany(
        Array.from({ length: 13 }, (_, index) => ({
          name,
          companyId: a._id,
          type: 'opportunity',
          stageId: stage!._id,
          userId: reader._id,
          expectedRevenue: 4.25,
          priority: index === 12 ? 'high' : 'medium',
        })),
      );
      const filter = {
        search: { query: name, fields: ['name'] },
        order: 'priority desc',
      };
      const board = (body: object) =>
        post('/crm/pipeline/search', body, readerCookie).set(
          'X-Company-Id',
          String(a._id),
        );
      const totals = (await board(filter).expect(201)).body;
      const first = (
        await board({ ...filter, lane: String(stage!._id) }).expect(201)
      ).body;
      const second = (
        await board({ ...filter, lane: String(stage!._id), offset: 12 }).expect(
          201,
        )
      ).body;
      expect(
        totals.stages.find((column: any) => column._id === String(stage!._id)),
      ).toMatchObject({ count: 13, revenue: 55.25 });
      expect(first.records).toHaveLength(12);
      expect(first.records[0]).toMatchObject({
        priority: 'high',
        canMove: false,
      });
      expect(first.hasMore).toBe(true);
      expect(second.records).toHaveLength(1);
      expect(second.hasMore).toBe(false);
    });

    it('validates teams and restricts team records and metrics to the current authorization scope', async () => {
      const payload = {
        name: 'Fixture sales team',
        companyId: String(a._id),
        teamLeaderId: String(seller._id),
        memberIds: [String(admin._id)],
      };
      await post('/api/CrmSalesTeam', payload, sellerCookie).expect(403);
      await post('/api/CrmSalesTeam', {
        ...payload,
        memberIds: [String(foreign._id)],
      }).expect(400);
      const { body: team } = await post('/api/CrmSalesTeam', payload).expect(
        201,
      );
      const { body: other } = await post('/api/CrmSalesTeam', {
        ...payload,
        name: 'Other team',
        teamLeaderId: String(admin._id),
        memberIds: [],
      }).expect(201);
      const { body: dedicated } = await post('/api/CrmStage', {
        name: 'Team-only assessment',
        companyId: String(a._id),
        salesTeamIds: [team._id],
        sequence: 35,
      }).expect(201);
      const { body: unrelated } = await post('/api/CrmStage', {
        name: 'Unrelated team column',
        companyId: String(a._id),
        salesTeamIds: [other._id],
        sequence: 36,
      }).expect(201);
      const lead = {
        name: 'Lead for team qualification',
        companyId: String(a._id),
        userId: String(seller._id),
        salesTeamId: team._id,
      };
      const { body: unqualified } = await post('/api/CrmLead', lead).expect(
        201,
      );
      const convertUrl = `/crm/leads/${unqualified._id}/convert`;
      await post(convertUrl, { salesTeamId: other._id }, sellerCookie).expect(
        400,
      );
      await post(convertUrl, { userId: String(reader._id) }).expect(400);
      await post(convertUrl, { userId: String(foreign._id) }).expect(400);
      await post(convertUrl, { stageId: unrelated._id }).expect(400);
      await post(convertUrl, {}, foreignCookie).expect(404);
      const { body: qualified } = await post(
        convertUrl,
        { stageId: dedicated._id },
        sellerCookie,
      ).expect(201);
      expect(qualified).toMatchObject({
        _id: unqualified._id,
        salesTeamId: team._id,
        stageId: dedicated._id,
      });
      await post('/api/CrmLead/search', {
        domain: [
          ['type', '=', 'lead'],
          ['_id', '=', qualified._id],
        ],
      }).expect(201, []);
      const { body: privateDeal } = await post('/api/CrmLead', {
        ...lead,
        type: 'opportunity',
        userId: String(admin._id),
        stageId: dedicated._id,
        expectedRevenue: 100,
        currencyCode: 'EUR',
      }).expect(201);
      await put(
        qualified._id,
        { expectedRevenue: 75, currencyCode: 'USD' },
        sellerCookie,
      ).expect(200);
      const scope = { domain: [['salesTeamId', '=', team._id]] };
      const board = (cookie: string, body: object) =>
        post('/crm/pipeline/search', body, cookie).set(
          'X-Company-Id',
          String(a._id),
        );
      const { body: adminBoard } = await board(adminCookie, {
        ...scope,
        salesTeamId: team._id,
      }).expect(201);
      expect(
        adminBoard.stages.some((stage: any) => stage._id === unrelated._id),
      ).toBe(false);
      expect(
        adminBoard.stages.find((stage: any) => stage._id === dedicated._id),
      ).toMatchObject({
        count: 2,
        currencyTotals: expect.arrayContaining([
          { currencyCode: 'USD', amount: 75 },
          { currencyCode: 'EUR', amount: 100 },
        ]),
      });
      const { body: sharedBoard } = await board(adminCookie, scope).expect(201);
      expect(
        sharedBoard.stages.some((stage: any) => stage._id === dedicated._id),
      ).toBe(false);
      expect(sharedBoard.fallback.count).toBe(2);
      const { body: sellerBoard } = await board(sellerCookie, {
        ...scope,
        salesTeamId: team._id,
        lane: dedicated._id,
      }).expect(201);
      expect(sellerBoard.records.map((entry: any) => entry._id)).toEqual([
        qualified._id,
      ]);
      const { body: sellerList } = await post(
        '/api/CrmLead/search',
        { domain: [['type', '=', 'opportunity'], ...scope.domain] },
        sellerCookie,
      ).expect(201);
      expect(sellerList.map((entry: any) => entry._id)).toEqual([
        qualified._id,
      ]);
      await board(sellerCookie, { salesTeamId: other._id }).expect(404);
      await post(
        '/api/CrmSalesTeam/read',
        { id: other._id },
        sellerCookie,
      ).expect(404);
      const sellerMetrics = () =>
        post(
          '/crm/teams/overview',
          { domain: [['_id', '=', team._id]] },
          sellerCookie,
        ).expect(201);
      expect((await sellerMetrics()).body.records[0]).toMatchObject({
        canEdit: false,
        memberCount: 2,
        metrics: {
          open: {
            count: 1,
            currencyTotals: [{ currencyCode: 'USD', amount: 75 }],
          },
        },
      });
      await post(
        '/api/CrmLead/read',
        { id: privateDeal._id },
        sellerCookie,
      ).expect(404);
      const teamAccess = await connection.model('Group').create({
        name: 'Explicit managed CRM records',
        companyIds: [a._id],
        modelAccess: [{ model: 'crm_team', read: true, write: false }],
      });
      await connection
        .model('User')
        .updateOne(
          { _id: seller._id },
          { $addToSet: { groupIds: teamAccess._id } },
        );
      try {
        const view = await post(
          '/api/CrmLead/read',
          { id: privateDeal._id },
          sellerCookie,
        ).expect(201);
        expect(view.body._access.write).toBe(false);
        expect((await sellerMetrics()).body.records[0].metrics.open.count).toBe(
          2,
        );
        await put(privateDeal._id, { priority: 'low' }, sellerCookie).expect(
          404,
        );
        await connection
          .model('Group')
          .updateOne(
            { _id: teamAccess._id },
            { $set: { 'modelAccess.0.write': true } },
          );
        await put(privateDeal._id, { priority: 'low' }, sellerCookie).expect(
          200,
        );
        await put(
          privateDeal._id,
          { salesTeamId: other._id, userId: String(seller._id) },
          sellerCookie,
        ).expect(403);
      } finally {
        await connection
          .model('User')
          .updateOne(
            { _id: seller._id },
            { $pull: { groupIds: teamAccess._id } },
          );
      }
      const teamUrl = `/api/CrmSalesTeam/${team._id}`;
      await request(app.getHttpServer())
        .put(teamUrl)
        .set('Cookie', sellerCookie)
        .send({ active: false })
        .expect(403);
      await request(app.getHttpServer())
        .put(teamUrl)
        .set('Cookie', adminCookie)
        .send({ active: false })
        .expect(200);
      await post('/api/CrmLead', lead).expect(400);
    });

    it('retains a shared stage across teams and assigns an eligible open stage when necessary', async () => {
      const first = (
        await post('/api/CrmSalesTeam', {
          name: 'First QA team',
          companyId: String(a._id),
          teamLeaderId: String(admin._id),
        }).expect(201)
      ).body;
      const second = (
        await post('/api/CrmSalesTeam', {
          name: 'Second QA team',
          companyId: String(a._id),
          teamLeaderId: String(admin._id),
        }).expect(201)
      ).body;
      const shared = (
        await post('/api/CrmStage', {
          name: 'Shared QA stage',
          companyId: String(a._id),
        }).expect(201)
      ).body;
      const dedicated = (
        await post('/api/CrmStage', {
          name: 'Dedicated QA stage',
          companyId: String(a._id),
          salesTeamIds: [first._id],
        }).expect(201)
      ).body;
      const { body: deal } = await post('/api/CrmLead', {
        name: 'Team change fixture',
        type: 'opportunity',
        companyId: String(a._id),
        salesTeamId: first._id,
        stageId: shared._id,
        userId: String(admin._id),
      }).expect(201);
      const retained = (
        await put(deal._id, { salesTeamId: second._id }).expect(200)
      ).body;
      expect(retained.stageId).toBe(shared._id);
      await put(deal._id, {
        salesTeamId: first._id,
        stageId: dedicated._id,
      }).expect(200);
      const reassigned = (
        await put(deal._id, { salesTeamId: second._id }).expect(200)
      ).body;
      expect(reassigned.stageId).not.toBe(dedicated._id);
      expect(reassigned.history.at(-1)).toMatchObject({
        fromStageId: dedicated._id,
        fromTeamId: first._id,
        salesTeamId: second._id,
      });
      await put(deal._id, {
        version: retained.version,
        priority: 'medium',
      }).expect(409);
    });

    it('uses one workflow for form edits and moving into Won, and preserves structured loss history', async () => {
      const stage = (
        await post('/api/CrmStage', {
          name: 'Accepted proposal',
          isWon: true,
          sequence: 1,
          companyId: String(a._id),
        }).expect(201)
      ).body;
      const reason = (
        await post('/api/CrmLostReason', {
          name: 'Timing',
          companyId: String(a._id),
        }).expect(201)
      ).body;
      const deal = (
        await post('/api/CrmLead', {
          name: 'Lifecycle test',
          type: 'opportunity',
          companyId: String(a._id),
        }).expect(201)
      ).body;
      const moved = (
        await post(`/crm/opportunities/${deal._id}/stage`, {
          stageId: stage._id,
          updatedAt: deal.updatedAt,
          version: deal.version,
        }).expect(201)
      ).body;
      expect(moved).toMatchObject({
        status: 'won',
        probability: 100,
        stageId: stage._id,
        version: 1,
      });
      expect(
        (await post('/api/CrmLead/read', { id: deal._id }).expect(201)).body
          .wonAt,
      ).toBe(moved.wonAt);
      await post(`/crm/opportunities/${deal._id}/stage`, {
        stageId: deal.stageId,
        updatedAt: deal.updatedAt,
        version: 0,
      }).expect(409);
      const reopened = (
        await put(deal._id, { stageId: deal.stageId }).expect(200)
      ).body;
      expect(reopened).toMatchObject({
        status: 'open',
        wonAt: null,
        dateClosed: null,
      });
      const lost = (
        await post(`/crm/opportunities/${deal._id}/status`, {
          status: 'lost',
          lostReasonId: reason._id,
          notes: 'Try again next quarter',
        }).expect(201)
      ).body;
      expect(lost).toMatchObject({
        status: 'lost',
        lostReasonId: reason._id,
        lostReason: 'Timing',
        probability: 0,
      });
      expect(lost.history.at(-1)).toMatchObject({
        event: 'lost',
        notes: 'Try again next quarter',
      });
      const query = { search: { fields: ['name'], query: 'Lifecycle test' } };
      const pipeline = (extra: object) =>
        post('/crm/pipeline/search', { ...query, ...extra })
          .set('X-Company-Id', String(a._id))
          .expect(201);
      expect(
        (await pipeline({})).body.stages.every((item: any) => !item.count),
      ).toBe(true);
      expect(
        (
          await pipeline({ domain: [['status', '=', 'lost']] })
        ).body.stages.some((item: any) => item.count === 1),
      ).toBe(true);
    });

    it('routes anonymous contact enquiries to a configured company, with an optional opportunity-only team', async () => {
      const publicPost = (data: object) =>
        request(app.getHttpServer()).post('/crm/inquiries').send(data);
      const message = {
        name: 'Website QA enquiry',
        email: 'website@example.test',
        phone: '+1 555 0100',
        message: 'Can you help with our ERP?',
      };
      process.env.CRM_CONTACT_COMPANY_CODE = 'CRM_TEST_A';
      try {
        await publicPost({ ...message, companyId: String(b._id) }).expect(400);
        await publicPost(message).expect(201, { received: true });
        const leads = connection.model<CrmLead>('CrmLead');
        expect(
          await leads.findOne({ email: message.email }).lean(),
        ).toMatchObject({
          companyId: a._id,
          type: 'lead',
          contactName: message.name,
          phone: message.phone,
          source: 'Website',
          description: message.message,
        });
        const team = (
          await post('/api/CrmSalesTeam', {
            name: 'QA Direct intake',
            companyId: String(a._id),
            teamLeaderId: String(admin._id),
            useLeads: false,
            useOpportunities: true,
          }).expect(201)
        ).body;
        process.env.CRM_CONTACT_SALES_TEAM_ID = team._id;
        const email = 'direct@example.test';
        await publicPost({ ...message, email }).expect(201, { received: true });
        const converted = await leads.findOne({ email }).lean();
        expect(converted).toMatchObject({
          type: 'opportunity',
          status: 'open',
        });
        expect(String(converted?.salesTeamId)).toBe(team._id);
        expect(converted?.stageId).toBeTruthy();
        await post(
          '/api/CrmLead/read',
          { id: String(converted?._id) },
          sellerCookie,
        ).expect(404);
      } finally {
        delete process.env.CRM_CONTACT_COMPANY_CODE;
        delete process.env.CRM_CONTACT_SALES_TEAM_ID;
      }
    });
  },
);
