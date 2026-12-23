import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppError } from '../src/shared/errors.js';
import {
  deriveTwoHoursModality,
  isVacationRequestType,
  meetsMinimumAnticipation,
  parseClockTime,
  parseMarkToleranceValue,
  parseTwoHoursMinutes,
  portionToDaysScaled,
  validateAttachmentFile,
  yearFromDate,
} from '../src/modules/balances/vacation-request-rules.js';

function appErrorOf(action: () => unknown): AppError {
  try {
    action();
  } catch (error) {
    assert.ok(error instanceof Error);
    assert.equal(error.name, 'AppError');
    return error as AppError;
  }
  throw new Error('La operación debía fallar con AppError');
}

function pdfContent(extra = ''): Buffer {
  return Buffer.from(`%PDF-1.4\n${extra}\n%%EOF`, 'latin1');
}

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

test('Etapa 5: anticipación mínima y modalidad de dos horas', () => {
  const startDate = '2091-01-10';
  const exactlyTwentyFourHours = new Date(2091, 0, 9, 0, 0, 0, 0);
  assert.equal(meetsMinimumAnticipation(startDate, exactlyTwentyFourHours), true);
  assert.equal(
    meetsMinimumAnticipation(startDate, new Date(exactlyTwentyFourHours.getTime() + 1)),
    false,
  );

  const previousNoon = new Date(2091, 0, 8, 12, 0, 0, 0);
  assert.equal(meetsMinimumAnticipation(startDate, previousNoon), true);
  assert.equal(deriveTwoHoursModality(startDate, previousNoon), 'NORMAL');

  const sameDayMorning = new Date(2091, 0, 10, 8, 0, 0, 0);
  assert.equal(meetsMinimumAnticipation(startDate, sameDayMorning), false);
  assert.equal(deriveTwoHoursModality(startDate, sameDayMorning), 'EMERGENCIA');

  const previousNight = new Date(2091, 0, 9, 23, 59, 59, 999);
  assert.equal(meetsMinimumAnticipation(startDate, previousNight), false);
  assert.equal(deriveTwoHoursModality(startDate, previousNight), 'EMERGENCIA');
});

test('Etapa 5: parseo de bloques, marcados y tolerancia informativa', () => {
  for (const minutes of [30, 60, 90, 120]) {
    assert.equal(parseTwoHoursMinutes(minutes), minutes);
    assert.equal(parseTwoHoursMinutes(String(minutes)), minutes);
  }
  const invalidBlock = appErrorOf(() => parseTwoHoursMinutes(45));
  assert.equal(invalidBlock.status, 400);
  assert.equal(invalidBlock.code, 'INVALID_TWO_HOURS_BLOCK');
  assert.equal(appErrorOf(() => parseTwoHoursMinutes(121)).code, 'INVALID_TWO_HOURS_BLOCK');
  assert.equal(appErrorOf(() => parseTwoHoursMinutes('sesenta')).code, 'INVALID_TWO_HOURS_BLOCK');

  assert.equal(parseClockTime('00:00', 'firstMarkTime'), '00:00');
  assert.equal(parseClockTime(' 23:59 ', 'firstMarkTime'), '23:59');
  for (const invalid of ['24:00', '7:30', '12:60', 'mediodía', '', null, 830]) {
    assert.equal(
      appErrorOf(() => parseClockTime(invalid, 'firstMarkTime')).code,
      'INVALID_MARK_TIME',
    );
  }

  assert.equal(parseMarkToleranceValue('5'), 5);
  assert.equal(parseMarkToleranceValue(0), 0);
  assert.equal(parseMarkToleranceValue(120), 120);
  assert.equal(parseMarkToleranceValue(121), 5);
  assert.equal(parseMarkToleranceValue(-1), 5);
  assert.equal(parseMarkToleranceValue('no-numérico'), 5);
  assert.equal(parseMarkToleranceValue(null), 5);
});

test('Etapa 5: tipos, años y porciones de día', () => {
  assert.equal(isVacationRequestType('VACACION_A_CUENTA'), true);
  assert.equal(isVacationRequestType('VACACION_PROGRAMADA'), true);
  assert.equal(isVacationRequestType('PERMISO_CON_GOCE'), false);
  assert.equal(isVacationRequestType('DOS_HORAS_ADMINISTRATIVAS'), false);

  assert.equal(yearFromDate('2091-01-08'), 2091);
  assert.equal(portionToDaysScaled('MEDIO_DIA') * 2n, portionToDaysScaled('DIA_COMPLETO'));
});

test('Etapa 5: validación de adjuntos PDF, PNG y JPEG', () => {
  const pdf = validateAttachmentFile({
    fileName: 'evidencia.pdf',
    mimeType: 'application/pdf',
    content: pdfContent(),
  });
  assert.equal(pdf.fileName, 'evidencia.pdf');
  assert.equal(pdf.mimeType, 'application/pdf');
  assert.equal(pdf.sizeBytes, pdfContent().length);
  assert.equal(pdf.sha256.length, 64);
  assert.match(pdf.sha256, /^[0-9a-f]{64}$/);

  const png = validateAttachmentFile({
    fileName: 'foto.PNG',
    mimeType: 'image/png; charset=binary',
    content: Buffer.concat([PNG_HEADER, Buffer.from([0x00, 0x01])]),
  });
  assert.equal(png.mimeType, 'image/png');

  const jpeg = validateAttachmentFile({
    fileName: 'respaldo.jpeg',
    mimeType: 'image/jpeg',
    content: Buffer.concat([JPEG_HEADER, Buffer.from([0x00, 0x01])]),
  });
  assert.equal(jpeg.mimeType, 'image/jpeg');

  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: 'evidencia.png',
        mimeType: 'application/pdf',
        content: pdfContent(),
      }),
    ).code,
    'INVALID_ATTACHMENT_TYPE',
  );
  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: 'evidencia.pdf',
        mimeType: 'application/pdf',
        content: Buffer.from('no es un pdf'),
      }),
    ).code,
    'ATTACHMENT_CONTENT_MISMATCH',
  );
  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: 'evidencia.pdf',
        mimeType: 'text/plain',
        content: pdfContent(),
      }),
    ).code,
    'INVALID_ATTACHMENT_TYPE',
  );
  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: 'evidencia.pdf',
        mimeType: 'application/pdf',
        content: Buffer.alloc(0),
      }),
    ).code,
    'EMPTY_ATTACHMENT',
  );
  const tooLarge = appErrorOf(() =>
    validateAttachmentFile({
      fileName: 'evidencia.pdf',
      mimeType: 'application/pdf',
      content: Buffer.alloc(2_097_153, 0x25),
    }),
  );
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.code, 'ATTACHMENT_TOO_LARGE');

  for (const fileName of ['../evidencia.pdf', 'carpeta/evidencia.pdf', '']) {
    assert.equal(
      appErrorOf(() =>
        validateAttachmentFile({
          fileName,
          mimeType: 'application/pdf',
          content: pdfContent(),
        }),
      ).code,
      'INVALID_ATTACHMENT_NAME',
    );
  }
  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: 'evidencia.exe',
        mimeType: 'application/pdf',
        content: pdfContent(),
      }),
    ).code,
    'INVALID_ATTACHMENT_TYPE',
  );
  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: undefined,
        mimeType: 'application/pdf',
        content: pdfContent(),
      }),
    ).code,
    'INVALID_ATTACHMENT_NAME',
  );
  assert.equal(
    appErrorOf(() =>
      validateAttachmentFile({
        fileName: 'evidencia.pdf',
        mimeType: 'application/pdf',
        content: 'texto en lugar de binario',
      }),
    ).code,
    'INVALID_ATTACHMENT_BODY',
  );
});
