export { DuplicateError } from './errors.js';
export { createResilientStorage, ServiceUnavailableError } from './resilient.js';

/**
 * Opens the store described by `config.database` (see databaseConfig in
 * config.js). Both stores expose the same async interface:
 *
 *   ping, close,
 *   createMessage, listMessages, setMessageHandled,
 *   createRegistration (throws DuplicateError), getRegistration, listRegistrations,
 *   setRegistrationStatus, registrationSummary, headcount,
 *   listEvents, getEvent, getCurrentEvent, saveEvent, setCurrentEvent,
 *   createGuestPhoto, getGuestPhoto, listGuestPhotos, reportGuestPhoto,
 *   setGuestPhotoStatus, deleteGuestPhoto, guestPhotoStats,
 *   listGalleryAlbums, saveGalleryAlbum, deleteGalleryAlbum, listGalleryPhotos, getGalleryPhoto,
 *   getGalleryPhotoBySlug, createGalleryPhoto, updateGalleryPhoto, deleteGalleryPhoto, galleryStats
 */
export async function openStorage(database) {
    if (database.client === 'mysql') {
        const { openMysql } = await import('./mysql.js');
        return openMysql(database);
    }
    if (database.client === 'postgres') {
        const { openPostgres } = await import('./postgres.js');
        return openPostgres(database);
    }
    const { openSqlite } = await import('./sqlite.js');
    return openSqlite(database.path);
}
