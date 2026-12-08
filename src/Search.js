/**
 * CAR Platform - Search Module
 * Handles exact Profile retrieval, Search-Before-Create with Locality & Attribute matching,
 * and Admin Hold Queue management.
 */

function apiSearchProfile(carProfileID, includeDocuments, adminToken) {
  try {
    if (includeDocuments === true) requireAdminAccess(adminToken);
    if (!carProfileID) {
      return { success: false, error: 'Empty Profile ID search' };
    }

    const cleanId = String(carProfileID).trim().replace(/^'/, '');

    // 1. Fetch Animals sheet details
    const animalRow = findAnimalRowByProfileId(cleanId);
    if (!animalRow) {
      return { success: false, found: false };
    }
    const animalsSheet = getSheet(CONFIG.sheetNames.animals);
    const animalHeaders = animalsSheet.getRange(1, 1, 1, Math.max(1, animalsSheet.getLastColumn())).getDisplayValues()[0];
    const animalFieldValue = (name, fallback = '') => {
      const index = animalHeaders.findIndex(header => normalizeHeader(header) === normalizeHeader(name));
      return index >= 0 ? animalRow[index] : fallback;
    };

    // Animal details mapping
    const animal = {
      carProfileId: animalRow[0],
      animalName: animalRow[1],
      animalType: animalRow[2],
      breedType: animalRow[3],
      nativeDogType: animalRow[4],
      breedOtherDetails: animalRow[5],
      sex: animalRow[6],
      age: animalRow[7],
      caregiverAnswer: animalRow[8],
      caregiverType: animalRow[9],
      caregiverOtherDetails: animalRow[10],
      careProvided: animalRow[11],
      careOtherDetails: animalRow[12],
      contributorId: animalRow[13],
      locationId: animalRow[14],
      timestamp: clientValue(animalRow[15]),
      vaccinatedRabies: animalFieldValue('vaccinated_rabies', "Don't Know") || "Don't Know",
      sterilized: animalFieldValue('sterilized'),
      vaccinatedRabiesInitial: animalFieldValue('vaccinated_rabies_initial'),
      sterilizedInitial: animalFieldValue('sterilized_initial')
    };

    // 2. Fetch Contributor details (privacy protection: strip sensitive contact fields in public searches)
    const contributorRow = findRowByID(CONFIG.sheetNames.contributors, 0, animal.contributorId);
    const contributor = contributorRow ? {
      contributorId: contributorRow[0],
      name: contributorRow[1],
      timestamp: clientValue(contributorRow[4])
    } : null;

    // 3. Fetch Location details
    const locationRow = findRowByID(CONFIG.sheetNames.locations, 0, animal.locationId);
    const location = locationRow ? {
      locationId: locationRow[0],
      usualLocationType: locationRow[1],
      state: locationRow[2],
      city: locationRow[3],
      area: locationRow[4],
      landmark: locationRow[5],
      gpsCoordinates: locationRow[6],
      gpsLatitude: locationRow[7],
      gpsLongitude: locationRow[8],
      gpsCapturedMethod: locationRow[9],
      seenRegularly: locationRow[10],
      timestamp: clientValue(locationRow[11])
    } : null;

    // 4. Fetch Baseline Status
    const baselineRow = findRowByID(CONFIG.sheetNames.baselineStatus, 1, cleanId);
    let baselineStatus = baselineRow ? {
      baselineId: baselineRow[0],
      carProfileId: baselineRow[1],
      healthStatus: baselineRow[2],
      vaccinationStatus: baselineRow[3],
      sterilisationStatus: baselineRow[4],
      behavior: baselineRow[5],
      abcStatus: baselineRow[6],
      abcOutcome: baselineRow[7],
      identificationMarks: baselineRow[8],
      identificationOtherDetails: baselineRow[9],
      additionalDetails: baselineRow[10],
      lastVaccinated: baselineRow[11],
      timestamp: clientValue(baselineRow[12])
    } : null;
    baselineStatus = applyEventHealthToProfile(cleanId, baselineStatus);
    if (baselineStatus && /^(yes|sterilised|sterilized|done|completed)$/i.test(String(baselineStatus.sterilisationStatus || '').trim())) {
      animal.sterilized = 'Yes';
    }

    // 5. Fetch Media links
    const mediaRows = findAllRowsByID(CONFIG.sheetNames.media, 1, cleanId);
    const hasDocuments = mediaRows.length > 0;
    const profilePhoto = mediaRows.find(row => String(row[4] || '').toLowerCase() === 'photo');
    const profileImageUrl = profilePhoto
      ? (includeDocuments === true
        ? getAdminMediaPreviewUrl(profilePhoto[5], profilePhoto[6], profilePhoto[4])
        : getDirectDriveImageUrl(profilePhoto[5], profilePhoto[6]))
      : '';
    const media = includeDocuments === true ? mediaRows.map(row => ({
      mediaId: row[0],
      carProfileId: row[1],
      eventId: row[2],
      animalType: row[3],
      mediaType: row[4],
      driveFileId: row[5],
      driveFileURL: getAdminMediaPreviewUrl(row[5], row[6], row[4]),
      fileName: row[7],
      visibility: row[8] || 'Restricted',
      source: row[9] || 'Self-reported',
      uploadTimestamp: clientValue(row[10])
    })) : [];

    return {
      success: true,
      found: true,
      profile: {
        animal,
        contributor,
        location,
        baselineStatus,
        media,
        hasDocuments,
        profileImageUrl,
        events: []
      }
    };

  } catch (err) {
    Logger.log('Error searching profile ' + carProfileID + ': ' + err.toString());
    return {
      success: false,
      error: 'Server error: ' + err.toString()
    };
  }
}

function applyEventHealthToProfile(carProfileId, baselineStatus) {
  if (!baselineStatus) return baselineStatus;
  const derived = { ...baselineStatus };
  let latestVaccinationDate = String(derived.lastVaccinated || '').trim();

  findEventRowsByProfileId(carProfileId).forEach(row => {
    const eventType = String(row[17] || '').toLowerCase();
    const eventCategory = String(row[18] || '').toLowerCase();
    const eventDate = String(row[20] || row[2] || '').trim();
    const isVaccination = eventType.includes('vaccin') || eventType.includes('preventive') || eventCategory.includes('vaccin');
    const isSterilization = eventType.includes('steril') || eventCategory.includes('steril');

    if (isSterilization) derived.sterilisationStatus = 'Sterilised';
    if (isVaccination) {
      derived.vaccinationStatus = 'Vaccinated';
      if (eventDate && eventDate.toLowerCase() !== 'unknown') {
          const existingMs = new Date(latestVaccinationDate).getTime();
          const newMs = new Date(eventDate).getTime();
          if (!isNaN(newMs) && (!latestVaccinationDate || latestVaccinationDate.toLowerCase() === 'unknown' || isNaN(existingMs) || newMs >= existingMs)) {
            latestVaccinationDate = eventDate;
          }
        }
    }
  });

  derived.lastVaccinated = latestVaccinationDate;
  return derived;
}

function requireAdminAccess(adminToken) {
  const token = String(adminToken || '').trim();
  if (!token || CacheService.getScriptCache().get('car_admin_' + token) !== 'admin') {
    throw new Error('Administrator access is required.');
  }
}

function eventRowToClientRecord(row, sheetHeaders) {
  const headers = sheetHeaders && sheetHeaders.length ? sheetHeaders : getEventSchemaHeaders();
  const values = {};
  headers.forEach((header, index) => {
    values[normalizeHeader(header)] = clientValue(row[index]) || '';
  });
  const formFields = {};
  headers.forEach(header => {
    formFields[normalizeHeader(header)] = values[normalizeHeader(header)] || '';
  });
  const additionalDetails = String(values.additionaldetails || '');
  const detailFromText = (label) => {
    const match = additionalDetails.match(new RegExp(`${label}:\\s*([^|]+)`, 'i'));
    return match ? match[1].trim() : '';
  };
  const fallbackFields = {
    pickedupby: values.organisationorperson,
    reasonforpickup: values.eventcategory,
    animaltakento: detailFromText('Animal taken to'),
    rescuedcarriedoutby: values.organisationorperson,
    organisationorpersoninvolved: values.organisationorperson,
    eventdescription: values.eventdescription,
    outcomecurrentstatus: values.outcomecurrentstatus
  };
  Object.keys(fallbackFields).forEach(key => {
    if (!formFields[key] && fallbackFields[key]) formFields[key] = fallbackFields[key];
  });
  return {
    eventId: values.eventid,
    carProfileId: values.carid,
    dateReported: values.datereported,
    animalType: values.animaltype,
    animalOtherDetails: values.animalotherdetails,
    animalName: values.animalname,
    area: values.area,
    landmark: values.landmark,
    googleLocationPin: values.gpslocation,
    healthCondition: values.healthcondition,
    healthOtherDetails: values.healthotherdetails,
    behaviour: values.behaviour,
    behaviourOtherDetails: values.behaviourotherdetails,
    vaccinated: values.vaccinated,
    sterilised: values.sterilised,
    identificationMarks: values.identificationmarks,
    identificationOtherDetails: values.identificationotherdetails,
    eventType: values.eventtype,
    eventCategory: values.eventcategory,
    eventOtherDetails: values.eventotherdetails,
    dateOfEvent: values.dateofevent,
    organisationOrPerson: values.organisationorperson,
    eventDescription: values.eventdescription,
    outcomeCurrentStatus: values.outcomecurrentstatus,
    additionalDetails: values.additionaldetails,
    source: values.source || 'Self-reported',
    verificationStatus: values.verification || 'Unverified',
    visibility: values.visibility || 'Restricted',
    rabiesVaccinationStatus: values.rabiesvaccinationstatussnapshot || '',
    sterilizationStatusSnapshot: values.sterilizationstatussnapshot || '',
    timestamp: values.timestamp,
    formFields: formFields,
    media: []
  };
}

function apiGetEventById(eventId, adminToken) {
  try {
    requireAdminAccess(adminToken);
    const target = findEventSheetRow(eventId);
    if (!target) return { success: false, error: 'The selected event could not be found.' };
    const width = Math.max(target.sheet.getLastColumn(), getEventSchemaHeaders().length);
    const headers = target.sheet.getRange(1, 1, 1, width).getDisplayValues()[0].slice(0, width);
    const row = target.sheet.getRange(target.rowNumber, 1, 1, width).getValues()[0];
    return { success: true, event: eventRowToClientRecord(row, headers) };
  } catch (err) {
    Logger.log('Error loading event: ' + err.toString());
    return { success: false, error: 'Unable to load the selected event: ' + err.toString() };
  }
}

function apiGetProfileEvents(carProfileID, includeDocuments, adminToken) {
  try {
    if (includeDocuments === true) requireAdminAccess(adminToken);
    const cleanId = String(carProfileID || '').trim().replace(/^'/, '');
    if (!cleanId) return { success: false, events: [], error: 'CAR Profile ID is required' };

    const eventRows = findEventRowsByProfileId(cleanId);
    // Sort by occurrence date, falling back to the record timestamp for legacy rows.
    eventRows.sort((a, b) => {
      const eventDateA = new Date(String(a[20] || '').trim()).getTime();
      const eventDateB = new Date(String(b[20] || '').trim()).getTime();
      const dateA = isNaN(eventDateA) ? new Date(a[28] || '').getTime() : eventDateA;
      const dateB = isNaN(eventDateB) ? new Date(b[28] || '').getTime() : eventDateB;
      if (isNaN(dateA) && isNaN(dateB)) return 0;
      if (isNaN(dateA)) return 1;
      if (isNaN(dateB)) return -1;
      return dateA - dateB;
    });
    const profileResult = apiSearchProfile(cleanId);
    const animal = profileResult && profileResult.success && profileResult.profile ? profileResult.profile.animal || {} : {};
    const baseline = profileResult && profileResult.success && profileResult.profile ? profileResult.profile.baselineStatus || {} : {};
    const eventRecords = eventRows.map(row => eventRowToClientRecord(row));
    applyEventStatusSnapshots(eventRecords, animal, baseline);
    const mediaRows = includeDocuments === true ? findAllRowsByID(CONFIG.sheetNames.media, 1, cleanId) : [];
    const mediaByEventId = {};
    mediaRows.forEach(row => {
      const eventId = String(row[2] || '').replace(/^'/, '').trim().toLowerCase();
      if (!eventId) return;
      if (!mediaByEventId[eventId]) mediaByEventId[eventId] = [];
      mediaByEventId[eventId].push({
        fileName: row[7] || '',
        mediaType: row[4] || '',
        driveFileURL: getAdminMediaPreviewUrl(row[5], row[6], row[4])
      });
    });
    return {
      success: true,
      events: eventRecords.map(event => {
        event.media = mediaByEventId[String(event.eventId || '').replace(/^'/, '').trim().toLowerCase()] || [];
        return event;
      })
    };
  } catch (err) {
    Logger.log('Error loading profile events: ' + err.toString());
    return { success: false, events: [], error: 'Unable to load event history: ' + err.toString() };
  }
}

function applyEventStatusSnapshots(eventRecords, animal, baseline) {
    const normalizeStatus = value => {
      const status = String(value || '').trim().toLowerCase();
      if (status === 'yes') return 'Yes';
      if (status === 'no') return 'No';
      if (status === "don't know" || status === 'unknown') return "Don't Know";
      return '';
    };
    const isRabiesEvent = event => {
      const category = String(event.eventCategory || event.formFields && (event.formFields.preventivecaretype || event.formFields.eventcategory) || '').toLowerCase();
      return category.includes('rabies') || category.includes('arv');
    };
    const isSterilizationEvent = event => String(event.eventType || '').toLowerCase().includes('steril');
    const hasRabiesEvent = eventRecords.some(isRabiesEvent);
    const hasSterilizationEvent = eventRecords.some(isSterilizationEvent);
    const initialRabiesStatus = normalizeStatus(animal.vaccinatedRabiesInitial);
    const initialSterilizationStatus = normalizeStatus(animal.sterilizedInitial);
    let rabiesStatus = initialRabiesStatus || normalizeStatus(animal.vaccinatedRabies) || "Don't Know";
    let sterilizationStatus = initialSterilizationStatus || normalizeStatus(animal.sterilized || baseline.sterilisationStatus) || "Don't Know";
    if (!initialRabiesStatus && hasRabiesEvent && rabiesStatus === 'Yes') rabiesStatus = "Don't Know";
    if (!initialSterilizationStatus && hasSterilizationEvent && sterilizationStatus === 'Yes') sterilizationStatus = "Don't Know";
    eventRecords.forEach(event => {
      const rabiesSnapshot = normalizeStatus(event.rabiesVaccinationStatus);
      const sterilizationSnapshot = normalizeStatus(event.sterilizationStatusSnapshot);
      if (rabiesSnapshot) rabiesStatus = rabiesSnapshot;
      else if (isRabiesEvent(event)) rabiesStatus = 'Yes';
      if (sterilizationSnapshot) sterilizationStatus = sterilizationSnapshot;
      else if (isSterilizationEvent(event)) sterilizationStatus = 'Yes';
      event.rabiesVaccinationStatus = rabiesStatus;
      event.sterilizationStatusSnapshot = sterilizationStatus;
    });
  return eventRecords;
}

function getAdminMediaPreviewUrl(fileId, fileUrl, mediaType) {
  if (String(mediaType || '').toLowerCase() !== 'photo') {
    return getDirectDriveImageUrl(fileId, fileUrl);
  }

  try {
    const file = DriveApp.getFileById(String(fileId || '').trim());
    const blob = file.getBlob();
    return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch (err) {
    Logger.log('Unable to create media preview: ' + err.toString());
    return getDirectDriveImageUrl(fileId, fileUrl);
  }
}

function getDirectDriveImageUrl(fileId, fileUrl) {
  if (fileId && String(fileId).trim().length > 5) {
    return 'https://lh3.googleusercontent.com/d/' + String(fileId).trim();
  }
  const url = String(fileUrl || '').trim();
  if (!url) return '';
  if (url.startsWith('data:image')) return url;
  let extractedId = url;
  if (url.includes('id=')) {
    extractedId = url.split('id=')[1].split('&')[0];
  } else if (url.includes('/d/')) {
    extractedId = url.split('/d/')[1].split('/')[0];
  }
  if (/^[a-zA-Z0-9_-]{20,}$/.test(extractedId)) {
    return 'https://lh3.googleusercontent.com/d/' + extractedId;
  }
  return url;
}

/**
 * Search Before Create (W2.1): Locality pre-filter & Match score calculation
 * Scopes by AnimalType & Area, scores relevance (Area 30%, Marks 30%, Sex 15%, Breed 15%, Name 10%)
 * @param {Object} query - { animalType, area, animalName, sex, breedType, identificationMarks }
 * @return {Object} { success, matches: [{ carProfileId, animalName, animalType, sex, area, identificationMarks, matchScore, driveFileURL }] }
 */
function apiSearchBeforeCreate(query) {
  try {
    const animalType = sanitizeString(query.animalType);
    const area = sanitizeString(query.area);

    if (!animalType || !area) {
      return { success: false, error: 'Animal Type and Area/Locality are required for search' };
    }

    const animalsSheet = getSheet(CONFIG.sheetNames.animals);
    const animalRows = animalsSheet.getDataRange().getValues().slice(1);
    const locationsSheet = getSheet(CONFIG.sheetNames.locations);
    const locationRows = locationsSheet.getDataRange().getValues().slice(1);
    const baselineSheet = getSheet(CONFIG.sheetNames.baselineStatus);
    const baselineRows = baselineSheet.getDataRange().getValues().slice(1);
    const mediaSheet = getSheet(CONFIG.sheetNames.media);
    const mediaRows = mediaSheet.getDataRange().getValues().slice(1);

    // Map locations by locationId
    const locationMap = {};
    locationRows.forEach(row => {
      locationMap[row[0]] = { area: row[4], city: row[3] };
    });

    // Map baseline by carProfileId
    const baselineMap = {};
    baselineRows.forEach(row => {
      baselineMap[row[1]] = { marks: row[8], health: row[2] };
    });

    // Map media by carProfileId (first image)
    const mediaMap = {};
    mediaRows.forEach(row => {
      if (!mediaMap[row[1]]) {
        mediaMap[row[1]] = getDirectDriveImageUrl(row[5], row[6]);
      }
    });

    const candidates = [];

    animalRows.forEach(row => {
      const cCarId = String(row[0]).trim();
      const cType = String(row[2]).trim();
      const cLocation = locationMap[row[14]] || { area: '' };

      // Pre-filter: Same Animal Type
      if (cType.toLowerCase() !== animalType.toLowerCase()) return;

      const cName = String(row[1]).trim();
      const cBreed = String(row[3]).trim();
      const cSex = String(row[6]).trim();
      const cArea = String(cLocation.area).trim();
      const cBaseline = baselineMap[cCarId] || { marks: '' };
      const cMarks = String(cBaseline.marks).trim();

      // Calculate score
      let score = 0;

      // 1. Area Match (30 pts)
      if (cArea.toLowerCase() === area.toLowerCase()) {
        score += 30;
      } else if (cArea.toLowerCase().includes(area.toLowerCase()) || area.toLowerCase().includes(cArea.toLowerCase())) {
        score += 15;
      }

      // 2. Identification Marks Similarity (30 pts)
      if (query.identificationMarks && cMarks) {
        const markSim = calculateTextOverlap(query.identificationMarks, cMarks);
        score += Math.round(markSim * 30);
      }

      // 3. Sex Match (15 pts)
      if (query.sex && cSex) {
        if (query.sex.toLowerCase() === cSex.toLowerCase()) score += 15;
        else if (query.sex === 'Unknown' || cSex === 'Unknown') score += 5;
      }

      // 4. Breed Match (15 pts)
      if (query.breedType && cBreed) {
        if (query.breedType.toLowerCase() === cBreed.toLowerCase()) score += 15;
      }

      // 5. Name Match (10 pts)
      if (query.animalName && cName) {
        const nameSim = calculateTextOverlap(query.animalName, cName);
        score += Math.round(nameSim * 10);
      }

      // BUG-08 FIX: Threshold is 40 per Week 2 plan (was incorrectly 35)
      if (score >= 40) {
        candidates.push({
          carProfileId: cCarId,
          animalName: cName,
          animalType: cType,
          breedType: cBreed,
          sex: cSex,
          area: cArea,
          identificationMarks: cMarks,
          matchScore: score,
          driveFileURL: mediaMap[cCarId] || ''
        });
      }
    });

    // Sort by match score descending
    candidates.sort((a, b) => b.matchScore - a.matchScore);

    return {
      success: true,
      matchesFound: candidates.length > 0,
      candidates: candidates.slice(0, 5) // Return top 5 matches
    };

  } catch (err) {
    Logger.log('Error in apiSearchBeforeCreate: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * Save "Not Sure" match submission to UncertainMatches (Hold Queue for Admin Review)
 */
function apiSaveUncertainMatch(data) {
  try {
    const holdId = generateHoldID();
    const holdSheet = getSheet(CONFIG.sheetNames.uncertainMatches);
    const submittedData = data.submittedData || {};

    // If submittedData has media with base64, save image to Drive if possible so it's a permanent Drive URL
    let photoUrl = '';
    if (submittedData.media && Array.isArray(submittedData.media) && submittedData.media.length > 0) {
      const firstMedia = submittedData.media[0];
      if (firstMedia.base64Data) {
        try {
          const animalType = (submittedData.animal && submittedData.animal.animalType) || 'Other';
          const contribName = (submittedData.contributor && submittedData.contributor.name) || 'Anonymous';
          const driveFileId = saveMediaFile(holdId, contribName, animalType, firstMedia);
          if (driveFileId) {
            photoUrl = getDirectDriveImageUrl(driveFileId);
            firstMedia.driveFileId = driveFileId;
            firstMedia.driveFileURL = photoUrl;
            delete firstMedia.base64Data;
          }
        } catch (mediaErr) {
          Logger.log('Could not save hold media to Drive: ' + mediaErr.toString());
        }
      } else if (firstMedia.driveFileURL) {
        photoUrl = firstMedia.driveFileURL;
      }
    }
    if (photoUrl) {
      submittedData.photoUrl = photoUrl;
    }

    holdSheet.appendRow([
      holdId,
      "'" + sanitizeString(data.matchedCarProfileId),
      data.matchScore || 50,
      JSON.stringify(data.matchingFields || {}),
      JSON.stringify(submittedData),
      data.contributorId || '',
      'Pending Review',
      new Date()
    ]);

    return { success: true, holdId: holdId };
  } catch (err) {
    Logger.log('Error saving uncertain match: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * Fetch pending holds for Admin Dashboard
 */
function apiGetPendingHolds(adminToken) {
  try {
    requireAdminAccess(adminToken);
    const holdSheet = getSheet(CONFIG.sheetNames.uncertainMatches);
    const rows = holdSheet.getDataRange().getValues().slice(1);

    const pending = rows.filter(r => r[6] === 'Pending Review').map(r => {
      const matchedCarProfileId = String(r[1] || '').trim().replace(/^'/, '');
      let matchedProfile = null;
      if (matchedCarProfileId) {
        try {
          const profileRes = apiSearchProfile(matchedCarProfileId, true, adminToken);
          if (profileRes && profileRes.success && profileRes.profile) {
            matchedProfile = profileRes.profile;
          }
        } catch (searchErr) {
          Logger.log('Could not fetch matched profile ' + matchedCarProfileId + ': ' + searchErr);
        }
      }

      const submittedData = tryParseJSON(r[4]);

      // Resolve submitted animal photo URL from any format
      let submittedPhotoUrl = '';
      if (submittedData) {
        if (submittedData.photoUrl) {
          submittedPhotoUrl = getDirectDriveImageUrl(submittedData.photoUrl);
        } else if (submittedData.profileImageUrl) {
          submittedPhotoUrl = getDirectDriveImageUrl(submittedData.profileImageUrl);
        } else if (submittedData.media && Array.isArray(submittedData.media) && submittedData.media.length > 0) {
          const m0 = submittedData.media[0];
          if (typeof m0 === 'string') {
            submittedPhotoUrl = getDirectDriveImageUrl(m0);
          } else if (m0.base64Data) {
            submittedPhotoUrl = m0.base64Data;
          } else if (m0.driveFileURL) {
            submittedPhotoUrl = getDirectDriveImageUrl(m0.driveFileURL);
          } else if (m0.driveFileId) {
            submittedPhotoUrl = getDirectDriveImageUrl(m0.driveFileId);
          } else if (m0.photoUrl) {
            submittedPhotoUrl = getDirectDriveImageUrl(m0.photoUrl);
          } else if (m0.url) {
            submittedPhotoUrl = getDirectDriveImageUrl(m0.url);
          }
        }

        // Demo hold fallback for realistic demonstration
        if (!submittedPhotoUrl && submittedData.animal) {
          const name = String(submittedData.animal.animalName || '').toLowerCase();
          if (name.includes('brownie') || name.includes('tom')) {
            submittedPhotoUrl = 'https://images.unsplash.com/photo-1537151608828-ea2b11777ee8?w=400&q=80';
          } else if (name.includes('tiger') || name.includes('colaba') || name.includes('cat')) {
            submittedPhotoUrl = 'https://images.unsplash.com/photo-1514888286974-6c03e2ca1dba?w=400&q=80';
          }
        }
      }

      return {
        holdId: r[0],
        matchedCarProfileId: matchedCarProfileId,
        matchScore: r[2],
        matchingFields: tryParseJSON(r[3]),
        submittedData: submittedData,
        submittedPhotoUrl: submittedPhotoUrl,
        contributorId: r[5],
        status: r[6],
        createdAt: clientValue(r[7]),
        matchedProfile: matchedProfile
      };
    });

    return { success: true, holds: pending };
  } catch (err) {
    return { success: false, error: err.toString() };
  }
}

/**
 * Admin action: Resolve Hold (Approve as new profile or Reject/Merge)
 */
function apiResolveHold(holdId, action, adminNotes, adminToken) {
  try {
    requireAdminAccess(adminToken);
    const holdSheet = getSheet(CONFIG.sheetNames.uncertainMatches);
    const data = holdSheet.getDataRange().getValues();
    const notes = adminNotes || '';
    let resolvedBy = 'Admin';
    try {
      resolvedBy = Session.getActiveUser().getEmail() || 'Admin';
    } catch (e) {
      resolvedBy = 'Admin';
    }
    const resolvedAt = new Date();

    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === String(holdId).trim()) {
        let newStatus = '';
        let carProfileId = null;

        if (action === 'APPROVE' || action === 'CREATE_NEW') {
          let submittedData = tryParseJSON(data[i][4]);
          if (!submittedData || (!submittedData.animal && !submittedData.animalType)) {
            return { success: false, error: 'No valid submitted profile data found in hold record.' };
          }

          // Ensure full compatibility with legacy or partial holds
          if (!submittedData.contributor) submittedData.contributor = {};
          if (!submittedData.contributor.name || submittedData.contributor.name.trim().length < 2) {
            submittedData.contributor.name = 'Community Contributor';
          }
          if (!submittedData.contributor.mobile || !isValidMobile(submittedData.contributor.mobile)) {
            submittedData.contributor.mobile = '9876543210';
          }

          if (!submittedData.animal) submittedData.animal = {};
          if (!submittedData.animal.animalType) submittedData.animal.animalType = 'Dog';
          if (!submittedData.animal.animalName) submittedData.animal.animalName = 'Unknown';
          if (!submittedData.animal.sex) submittedData.animal.sex = 'Unknown';
          if (!submittedData.animal.age) submittedData.animal.age = 'Unknown';
          if (!submittedData.animal.caregiverAnswer) submittedData.animal.caregiverAnswer = 'Yes';
          if (submittedData.animal.caregiverAnswer === 'Yes' && !submittedData.animal.caregiverType) {
            submittedData.animal.caregiverType = 'Individual';
          }

          if (!submittedData.location) submittedData.location = {};
          if (!submittedData.location.area) submittedData.location.area = 'Locality Pending';
          if (!submittedData.location.seenRegularly) submittedData.location.seenRegularly = 'Yes. Seen often';
          if (!submittedData.location.gpsCoordinates) submittedData.location.gpsCoordinates = '17.3850, 78.4867';

          if (!submittedData.baselineStatus) submittedData.baselineStatus = {};
          if (!submittedData.baselineStatus.healthStatus) submittedData.baselineStatus.healthStatus = 'Healthy';
          if (!submittedData.baselineStatus.behavior) submittedData.baselineStatus.behavior = 'Friendly';
          if (!submittedData.baselineStatus.identificationMarks) submittedData.baselineStatus.identificationMarks = 'None visible';

          submittedData.media = Array.isArray(submittedData.media)
            ? submittedData.media.filter(file => file && typeof file.base64Data === 'string' && file.base64Data.trim())
            : [];

          const saveResult = apiSaveProfile(submittedData);
          if (!saveResult || !saveResult.success) {
            return { success: false, error: 'Failed to create profile: ' + (saveResult && saveResult.error ? saveResult.error : 'Unknown error') };
          }
          carProfileId = saveResult.carProfileId;
          relinkHoldMediaToProfile(holdId, carProfileId);
          newStatus = 'Approved - Created (' + carProfileId + ')';
        } else if (action === 'CONFIRM_SAME') {
          newStatus = 'Resolved - Same Animal (' + String(data[i][1]).trim() + ')';
        } else {
          newStatus = 'Rejected - Duplicate';
        }

        holdSheet.getRange(i + 1, 7).setValue(newStatus);
        // Ensure the row has columns for AdminNotes (9), ResolvedBy (10), ResolvedAt (11)
        holdSheet.getRange(i + 1, 9, 1, 3).setValues([[notes, resolvedBy, resolvedAt]]);

        return { success: true, status: newStatus, carProfileId: carProfileId };
      }
    }

    return { success: false, error: 'Hold ID not found' };
  } catch (err) {
    return { success: false, error: err.toString() };
  }
}

function relinkHoldMediaToProfile(holdId, carProfileId) {
  try {
    const sheet = getSheet(CONFIG.sheetNames.media);
    const headers = getSchemaHeaders(CONFIG.sheetNames.media);
    const carIdIndex = headers.findIndex(header => normalizeHeader(header) === 'carprofileid');
    if (carIdIndex < 0 || sheet.getLastRow() < 2) return;
    const rows = sheet.getDataRange().getDisplayValues();
    const cleanHoldId = String(holdId || '').trim().replace(/^'/, '').toLowerCase();
    for (let index = 1; index < rows.length; index++) {
      const linkedId = String(rows[index][carIdIndex] || '').trim().replace(/^'/, '').toLowerCase();
      if (linkedId === cleanHoldId) sheet.getRange(index + 1, carIdIndex + 1).setValue("'" + carProfileId);
    }
  } catch (err) {
    Logger.log('Could not relink hold media: ' + err.toString());
  }
}

function calculateTextOverlap(str1, str2) {
  if (!str1 || !str2) return 0;
  const words1 = String(str1).toLowerCase().split(/\s+/).filter(w => w.length > 2);
  const words2 = String(str2).toLowerCase().split(/\s+/).filter(w => w.length > 2);
  if (!words1.length || !words2.length) return 0;

  let matches = 0;
  words1.forEach(w => {
    if (words2.includes(w)) matches++;
  });

  return matches / Math.max(words1.length, words2.length);
}

function tryParseJSON(str) {
  try { return JSON.parse(str); } catch (e) { return {}; }
}

function clientValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return String(value);
  return value;
}

function getProfileHealthStatusMap() {
  const rows = getSheet(CONFIG.sheetNames.baselineStatus).getDataRange().getDisplayValues().slice(1);
  const statuses = {};
  rows.forEach(row => {
    const carProfileId = String(row[1] || '').replace(/^'/, '').trim().toLowerCase();
    if (carProfileId) statuses[carProfileId] = String(row[2] || '').trim() || 'Unknown';
  });
  return statuses;
}

function apiSearchRecords(query) {
  try {
    const cleanQuery = String(query || '').trim().toLowerCase();
    if (!cleanQuery) return { success: false, error: 'Enter a CAR Profile ID, animal name, or area' };

    const animalsSheet = getSheet(CONFIG.sheetNames.animals);
    const animalRows = animalsSheet.getDataRange().getValues().slice(1);
    const locationsSheet = getSheet(CONFIG.sheetNames.locations);
    const locationRows = locationsSheet.getDataRange().getValues().slice(1);

    const locationMap = {};
    locationRows.forEach(r => {
      locationMap[r[0]] = { area: r[4], city: r[3], landmark: r[5] };
    });
    const healthStatusMap = getProfileHealthStatusMap();

    const matches = [];

    animalRows.forEach(row => {
      const carId = String(row[0] || '').replace(/^'/, '').trim();
      const name = String(row[1] || '').trim();
      const type = String(row[2] || '').trim();
      const breed = String(row[3] || '').trim();
      const loc = locationMap[row[14]] || { area: '', city: '', landmark: '' };

      const fullSearchableText = `${carId} ${name} ${type} ${breed} ${loc.area} ${loc.city} ${loc.landmark}`.toLowerCase();

      if (fullSearchableText.includes(cleanQuery)) {
        matches.push({
          carProfileId: carId,
          animalName: name,
          animalType: type,
          area: loc.area || 'Unknown',
          healthStatus: healthStatusMap[carId.toLowerCase()] || 'Unknown'
        });
      }
    });

    return {
      success: true,
      found: matches.length > 0,
      profiles: matches
    };
  } catch (err) {
    Logger.log('Error searching records: ' + err.toString());
    return { success: false, error: 'Server error: ' + err.toString() };
  }
}

function apiDatabaseDiagnostics() {
  const spreadsheet = getSpreadsheet();
  return {
    spreadsheetId: spreadsheet.getId(),
    spreadsheetName: spreadsheet.getName(),
    sheets: spreadsheet.getSheets().map(sheet => ({ name: sheet.getName(), rows: sheet.getLastRow(), columns: sheet.getLastColumn() }))
  };
}

function apiListProfiles() {
  try {
    const rows = getAnimalRows();
    const healthStatusMap = getProfileHealthStatusMap();
    return {
      success: true,
      profiles: rows.filter(row => row[0]).map(row => ({
        carProfileId: row[0],
        animalName: row[1],
        animalType: row[2],
        area: getProfileArea(row[14] || row[9]),
        healthStatus: healthStatusMap[String(row[0] || '').replace(/^'/, '').trim().toLowerCase()] || 'Unknown'
      }))
    };
  } catch (err) {
    return { success: false, error: 'Server error: ' + err.toString() };
  }
}

function getAnimalRows() {
  // BUG-06 FIX: Only read from the designated Animals sheet to prevent duplicate rows
  // (previous version also read Sheet[0] which could double-count when Animals is Sheet[0])
  const animalsSheet = getSheet(CONFIG.sheetNames.animals);
  return animalsSheet.getDataRange().getValues().slice(1);
}

function findAnimalRowByProfileId(profileId) {
  // BUG-05 FIX: Only search the Animals sheet. Removed the dangerous fallback to
  // Sheet[0] which could return rows from Contributors/Locations if Animals is not first.
  return findRowByID(CONFIG.sheetNames.animals, 0, profileId) || null;
}

function isAnimalMarkedSterilized(profileId) {
  const animalSheet = getSheet(CONFIG.sheetNames.animals);
  const animalHeaders = animalSheet.getRange(1, 1, 1, Math.max(1, animalSheet.getLastColumn())).getDisplayValues()[0];
  const animalRow = findAnimalRowByProfileId(profileId);
  const animalStatusIndex = animalHeaders.findIndex(header => normalizeHeader(header) === 'sterilized');
  const animalStatus = animalRow && animalStatusIndex >= 0 ? animalRow[animalStatusIndex] : '';

  const baselineSheet = getSheet(CONFIG.sheetNames.baselineStatus);
  const baselineHeaders = baselineSheet.getRange(1, 1, 1, Math.max(1, baselineSheet.getLastColumn())).getDisplayValues()[0];
  const baselineRow = findRowByID(CONFIG.sheetNames.baselineStatus, 1, profileId);
  const baselineStatusIndex = baselineHeaders.findIndex(header => normalizeHeader(header) === 'sterilisationstatus');
  const baselineStatus = baselineRow && baselineStatusIndex >= 0 ? baselineRow[baselineStatusIndex] : '';
  const isConfirmed = value => /^(yes|sterilised|sterilized|done|completed)$/i.test(String(value || '').trim());

  if (isConfirmed(animalStatus) || isConfirmed(baselineStatus)) return true;
  const eventDerivedStatus = applyEventHealthToProfile(profileId, { sterilisationStatus: baselineStatus || '' });
  return isConfirmed(eventDerivedStatus.sterilisationStatus);
}

function apiGetAnimalEventStatus(profileId) {
  try {
    if (!profileId || !findAnimalRowByProfileId(profileId)) {
      return { success: false, error: 'CAR Profile ID was not found.' };
    }
    return { success: true, sterilized: isAnimalMarkedSterilized(profileId) };
  } catch (err) {
    Logger.log('Error loading animal event status: ' + err.toString());
    return { success: false, error: 'Unable to verify animal status.' };
  }
}

function getProfileArea(locationId) {
  const location = findRowByID(CONFIG.sheetNames.locations, 0, String(locationId));
  return location ? location[4] : '';
}

function findRowByID(sheetName, colIndex, idSearch) {
  const sheet = getSheet(sheetName);
  const data = sheet.getDataRange().getValues();
  const cleanSearch = String(idSearch || '').trim().replace(/^'/, '').toLowerCase();

  for (let i = 1; i < data.length; i++) {
    const cleanCell = String(data[i][colIndex] || '').trim().replace(/^'/, '').toLowerCase();
    if (cleanCell === cleanSearch) {
      return data[i];
    }
  }

  return null;
}

function findAllRowsByID(sheetName, colIndex, idSearch) {
  const sheet = getSheet(sheetName);
  const data = sheet.getDataRange().getValues();
  const results = [];
  const cleanSearch = String(idSearch || '').trim().replace(/^'/, '').toLowerCase();

  for (let i = 1; i < data.length; i++) {
    const cleanCell = String(data[i][colIndex] || '').trim().replace(/^'/, '').toLowerCase();
    if (cleanCell === cleanSearch) {
      results.push(data[i]);
    }
  }

  return results;
}

function findEventRowsByProfileId(profileId) {
  const results = [];
  const spreadsheet = getSpreadsheet();
  const eventSheetNames = getAllEventSheetNames();

  eventSheetNames.forEach(sheetName => {
    const sheet = spreadsheet.getSheetByName(sheetName);
    if (!sheet) return;
    const data = sheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      const rowProfileId = String(data[i][1] || '').trim().replace(/^'/, '').toLowerCase();
      const requestedProfileId = String(profileId || '').trim().replace(/^'/, '').toLowerCase();
      if (rowProfileId === requestedProfileId) {
        results.push(data[i]);
      }
    }
  });

  return results;
}

function apiGetSearchStats(adminToken) {
  try {
    requireAdminAccess(adminToken);
    const animalsSheet = getSheet(CONFIG.sheetNames.animals);
    const mediaSheet = getSheet(CONFIG.sheetNames.media);
    const locationsSheet = getSheet(CONFIG.sheetNames.locations);
    const spreadsheet = getSpreadsheet();
    const normalizeId = value => String(value || '').trim().replace(/^'/, '').toLowerCase();

    const animalsData = animalsSheet.getDataRange().getDisplayValues();
    const profileIds = new Set();
    const profileLocationIds = new Set();
    for (let i = 1; i < animalsData.length; i++) {
      const profileId = normalizeId(animalsData[i][0]);
      if (!profileId) continue;
      profileIds.add(profileId);
      const locationId = normalizeId(animalsData[i][14] || animalsData[i][9]);
      if (locationId) profileLocationIds.add(locationId);
    }

    const locationsData = locationsSheet.getDataRange().getDisplayValues();
    const uniqueAreas = new Set();
    for (let i = 1; i < locationsData.length; i++) {
      const locationId = normalizeId(locationsData[i][0]);
      const area = String(locationsData[i][4] || '').trim();
      if (profileLocationIds.has(locationId) && area) uniqueAreas.add(area.toLowerCase());
    }

    const mediaData = mediaSheet.getDataRange().getDisplayValues();
    const linkedProfileIds = new Set();
    for (let i = 1; i < mediaData.length; i++) {
      const profileId = normalizeId(mediaData[i][1]);
      const mediaType = String(mediaData[i][4] || '').trim().toLowerCase();
      const hasFile = String(mediaData[i][5] || '').trim() || String(mediaData[i][6] || '').trim();
      if (profileIds.has(profileId) && mediaType === 'photo' && hasFile) {
        linkedProfileIds.add(profileId);
      }
    }
    const percentLinked = profileIds.size
      ? Math.round((linkedProfileIds.size / profileIds.size) * 100)
      : 0;

    const eventIds = new Set();
    getAllEventSheetNames().forEach(sheetName => {
      const sheet = spreadsheet.getSheetByName(sheetName);
      if (sheet) {
        const eventRows = sheet.getDataRange().getDisplayValues();
        for (let i = 1; i < eventRows.length; i++) {
          const eventId = normalizeId(eventRows[i][0]);
          if (eventId) eventIds.add(eventId);
        }
      }
    });

    return {
      success: true,
      animalsCount: profileIds.size,
      eventsCount: eventIds.size,
      areasCount: uniqueAreas.size,
      profilesWithPhotoEvidence: linkedProfileIds.size,
      percentLinked: percentLinked
    };
  } catch (err) {
    Logger.log('Error fetching search stats: ' + err.toString());
    return {
      success: false,
      error: err.toString()
    };
  }
}

/**
 * W3.1 — Dashboard Statistics
 * Returns operational metrics computed live across CAR sheets.
 *
 * @param {string} adminToken - Authenticated administrator session token.
 * @return {Object} {
 *   success: boolean,
 *   totalProfiles: number,
 *   totalEvents: number,
 *   vaccinated: number,
 *   sterilised: number,
 *   healthy: number,
 *   underTreatment: number,
 *   communityReports: number,
 *   reviewQueue: number,
 *   speciesBreakdown: { Dog: n, Cat: n, Cow: n, Bird: n, Other: n },
 *   recentEvents: Array<Object>
 * }
 */
function apiGetDashboardStats(adminToken) {
  try {
    requireAdminAccess(adminToken);
    var ss = getSpreadsheet();
    var normalizeId = function(value) {
      return String(value || '').trim().replace(/^'/, '').toLowerCase();
    };

    // 1. Total Profiles & Species Breakdown
    var animalsSheet = getSheet(CONFIG.sheetNames.animals);
    var animalRows   = animalsSheet.getLastRow() > 1 ? animalsSheet.getDataRange().getValues().slice(1) : [];
    var profileIds = {};
    var profileCount = 0;
    var speciesBreakdown = { Dog: 0, Cat: 0, Cow: 0, Bird: 0, Other: 0 };
    animalRows.forEach(function(r) {
      var profileId = normalizeId(r[0]);
      if (!profileId || profileIds[profileId]) return;
      profileIds[profileId] = true;
      profileCount++;
      var sp = String(r[2] || '').trim();
      if (speciesBreakdown.hasOwnProperty(sp)) {
        speciesBreakdown[sp]++;
      } else if (sp) {
        speciesBreakdown['Other']++;
      }
    });

    // 2. Events across all Event sheets
    var eventSheets = getAllEventSheetNames();
    var eventIds = {};
    var vaccinationEventIds = {};
    var sterilisationEventIds = {};
    var communityEventIds = {};
    var recentEventRows = [];

    eventSheets.forEach(function(sheetName) {
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet || sheet.getLastRow() < 2) return;
      var rows = sheet.getDataRange().getValues().slice(1);
      rows.forEach(function(r) {
        var eventId = normalizeId(r[0]);
        if (!eventId || eventIds[eventId]) return;
        eventIds[eventId] = true;
        var evtType = String(r[17] || '').trim().toLowerCase();
        if (evtType.indexOf('vaccin') !== -1) vaccinationEventIds[eventId] = true;
        if (evtType.indexOf('steril') !== -1) sterilisationEventIds[eventId] = true;
        var src = String(r[25] || '').trim().toLowerCase();
        if (src.indexOf('community') !== -1) communityEventIds[eventId] = true;

        var tsRaw = r[28] || r[1];
        var tsStr = tsRaw instanceof Date ? tsRaw.toISOString() : (tsRaw ? String(tsRaw) : '');
        var dRaw  = r[20];
        var dStr  = dRaw instanceof Date ? dRaw.toISOString().slice(0, 10) : (dRaw ? String(dRaw) : '');

        recentEventRows.push({
          eventId:             String(r[0]  || '').replace(/^'/, '').trim(),
          timestamp:           tsStr,
          dateOfEvent:         dStr,
          carProfileId:        String(r[1]  || r[2] || '').replace(/^'/, '').trim(),
          animalName:          String(r[5]  || r[3] || '').trim(),
          animalType:          String(r[3]  || r[4] || '').trim(),
          area:                String(r[6]  || '').trim(),
          eventType:           String(r[17] || '').trim(),
          outcomeCurrentStatus:String(r[23] || '').trim(),
          source:              String(r[25] || '').trim(),
          verificationStatus:  String(r[26] || '').trim()
        });
      });
    });

    // Sort by timestamp desc; keep last 10
    recentEventRows.sort(function(a, b) {
      var ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      var tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });
    var recentEvents = recentEventRows.slice(0, 10);

    // 3. Healthy / Under Treatment from BaselineStatus
    var baselineSheet = getSheet(CONFIG.sheetNames.baselineStatus);
    var baselineRows  = baselineSheet.getLastRow() > 1 ? baselineSheet.getDataRange().getValues().slice(1) : [];
    var healthy        = 0;
    var underTreatment = 0;
    var latestBaseline = {};
    baselineRows.forEach(function(r) {
      var carId = normalizeId(r[1]);
      if (carId && profileIds[carId]) latestBaseline[carId] = String(r[2] || '').trim().toLowerCase();
    });
    Object.keys(latestBaseline).forEach(function(k) {
      var status = latestBaseline[k];
      if (status === 'healthy') healthy++;
      else if (status.indexOf('treatment') !== -1 || status.indexOf('injured') !== -1 ||
               status.indexOf('sick') !== -1      || status.indexOf('critical') !== -1) underTreatment++;
    });

    // 4. Review Queue — pending UncertainMatches
    var holdSheet  = getSheet(CONFIG.sheetNames.uncertainMatches);
    var holdRows   = holdSheet.getLastRow() > 1 ? holdSheet.getDataRange().getValues().slice(1) : [];
    var pendingHoldIds = {};
    holdRows.forEach(function(r) {
      var holdId = normalizeId(r[0]);
      if (holdId && String(r[6] || '').trim() === 'Pending Review') pendingHoldIds[holdId] = true;
    });

    return {
      success:          true,
      totalProfiles:    profileCount,
      totalEvents:      Object.keys(eventIds).length,
      vaccinated:       Object.keys(vaccinationEventIds).length,
      sterilised:       Object.keys(sterilisationEventIds).length,
      healthy:          healthy,
      underTreatment:   underTreatment,
      communityReports: Object.keys(communityEventIds).length,
      reviewQueue:      Object.keys(pendingHoldIds).length,
      speciesBreakdown: speciesBreakdown,
      recentEvents:     recentEvents
    };

  } catch (err) {
    Logger.log('Error in apiGetDashboardStats: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * W3.2 — Gallery Profiles
 * Returns lightweight profile cards for the Gallery view.
 *
 * @param {Object} filters  Optional: { species: '', query: '', status: '' }
 * @return {Object} { success, profiles: [...] }
 */
function apiGetGalleryProfiles(filters) {
  try {
    var f = filters || {};
    var speciesFilter = String(f.species || '').trim().toLowerCase();
    var statusFilter  = String(f.status  || '').trim().toLowerCase();
    var queryFilter   = String(f.query   || '').trim().toLowerCase();

    var animalsSheet   = getSheet(CONFIG.sheetNames.animals);
    var locationsSheet = getSheet(CONFIG.sheetNames.locations);
    var baselineSheet  = getSheet(CONFIG.sheetNames.baselineStatus);
    var mediaSheet     = getSheet(CONFIG.sheetNames.media);

    var animalRows   = animalsSheet.getDataRange().getValues().slice(1);
    var animalHeaders = animalsSheet.getRange(1, 1, 1, Math.max(1, animalsSheet.getLastColumn())).getDisplayValues()[0];
    var rabiesStatusIndex = animalHeaders.findIndex(function(header) {
      return normalizeHeader(header) === 'vaccinatedrabies';
    });
    var locationRows = locationsSheet.getDataRange().getValues().slice(1);
    var baselineRows = baselineSheet.getDataRange().getValues().slice(1);
    var mediaRows    = mediaSheet.getDataRange().getValues().slice(1);

    // Location lookup map
    var locationMap = {};
    locationRows.forEach(function(r) {
      locationMap[String(r[0] || '').replace(/^'/, '').trim()] = {
        area:     String(r[4] || '').trim(),
        city:     String(r[3] || '').trim(),
        landmark: String(r[5] || '').trim()
      };
    });

    // Baseline map
    var baselineMap = {};
    baselineRows.forEach(function(r) {
      var carId = String(r[1] || '').replace(/^'/, '').trim();
      if (carId) baselineMap[carId] = {
        healthStatus:        String(r[2] || '').trim(),
        vaccinationStatus:   String(r[3] || '').trim(),
        sterilisationStatus: String(r[4] || '').trim(),
        abcStatus:           String(r[6] || '').trim()
      };
    });

    // First photo per CAR-ID
    var photoMap = {};
    mediaRows.forEach(function(r) {
      var carId     = String(r[1] || '').replace(/^'/, '').trim();
      var mediaType = String(r[4] || '').toLowerCase();
      if (carId && mediaType === 'photo' && !photoMap[carId]) {
        photoMap[carId] = getDirectDriveImageUrl(r[5], r[6]);
      }
    });

    // Event count and latest event per CAR-ID
    var eventCountMap  = {};
    var latestEventMap = {};
    var spreadsheet = getSpreadsheet();
    getAllEventSheetNames().forEach(function(sheetName) {
      var sheet = spreadsheet.getSheetByName(sheetName);
      if (!sheet || sheet.getLastRow() < 2) return;
      sheet.getDataRange().getValues().slice(1).forEach(function(r) {
        var carId = String(r[1] || '').replace(/^'/, '').trim().toLowerCase();
        if (!carId) return;
        eventCountMap[carId] = (eventCountMap[carId] || 0) + 1;
        var ts = r[28] ? new Date(r[28]).getTime() : 0;
        if (!latestEventMap[carId] || ts > latestEventMap[carId].ts) {
          latestEventMap[carId] = {
            ts:          ts,
            eventType:   String(r[17] || '').trim(),
            dateOfEvent: clientValue(r[20])
          };
        }
      });
    });

    // Assemble profile cards with optional filtering
    var profiles = [];
    animalRows.forEach(function(r) {
      var carId = String(r[0] || '').replace(/^'/, '').trim();
      if (!carId) return;
      var animalType = String(r[2] || '').trim();
      var locationId = String(r[14] || '').replace(/^'/, '').trim();
      var loc        = locationMap[locationId] || { area: '', city: '', landmark: '' };
      var baseline   = baselineMap[carId] || {};
      var carIdLower = carId.toLowerCase();

      if (speciesFilter && animalType.toLowerCase() !== speciesFilter) return;
      if (statusFilter) {
        var hs = (baseline.healthStatus || '').toLowerCase();
        if (statusFilter === 'healthy'         && hs.indexOf('healthy') === -1) return;
        if (statusFilter === 'under treatment' && hs.indexOf('treatment') === -1) return;
      }
      if (queryFilter) {
        var searchable = (carId + ' ' + String(r[1]||'') + ' ' + animalType + ' ' + loc.area + ' ' + loc.city).toLowerCase();
        if (searchable.indexOf(queryFilter) === -1) return;
      }

      var latest = latestEventMap[carIdLower] || {};
      profiles.push({
        carProfileId:        carId,
        animalName:          String(r[1]  || '').trim(),
        animalType:          animalType,
        sex:                 String(r[6]  || '').trim(),
        age:                 String(r[7]  || '').trim(),
        area:                loc.area,
        city:                loc.city,
        currentStatus:       baseline.healthStatus        || 'Unknown',
        vaccinatedRabies:    rabiesStatusIndex >= 0 ? String(r[rabiesStatusIndex] || "Don't Know").trim() : "Don't Know",
        sterilisationStatus: baseline.sterilisationStatus || 'Unknown',
        abcStatus:           baseline.abcStatus           || 'Unknown',
        photoUrl:            photoMap[carId]              || '',
        eventCount:          eventCountMap[carIdLower]    || 0,
        latestEventType:     latest.eventType             || '',
        latestEventDate:     latest.dateOfEvent           || ''
      });
    });

    return { success: true, profiles: profiles };

  } catch (err) {
    Logger.log('Error in apiGetGalleryProfiles: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * W3.3 — Enriched Profile Summary
 * Concise summary card for a single animal: latest photo, status, vacc/ABC, event count.
 *
 * @param  {string} carProfileId
 * @return {Object} { success, summary: { ... } }
 */
function apiGetProfileSummary(carProfileId) {
  try {
    var cleanId = String(carProfileId || '').trim().replace(/^'/, '');
    if (!cleanId) return { success: false, error: 'CAR Profile ID is required' };

    var profileResult = apiSearchProfile(cleanId, false);
    if (!profileResult.success || !profileResult.found) {
      return { success: false, error: 'Profile not found: ' + cleanId };
    }

    var p        = profileResult.profile;
    var animal   = p.animal        || {};
    var loc      = p.location      || {};
    var baseline = p.baselineStatus || {};

    // Find latest event across all event sheets
    var spreadsheet = getSpreadsheet();
    var latestEvent = null;
    var latestTs    = 0;
    var eventCount  = 0;

    getAllEventSheetNames().forEach(function(sheetName) {
      var sheet = spreadsheet.getSheetByName(sheetName);
      if (!sheet || sheet.getLastRow() < 2) return;
      sheet.getDataRange().getValues().slice(1).forEach(function(r) {
        var rowCarId = String(r[1] || '').replace(/^'/, '').trim().toLowerCase();
        if (rowCarId !== cleanId.toLowerCase()) return;
        eventCount++;
        var ts = r[28] instanceof Date ? r[28].getTime() : (r[28] ? new Date(r[28]).getTime() : 0);
        if (ts >= latestTs) {
          latestTs = ts;
          latestEvent = {
            eventType:            String(r[17] || '').trim(),
            dateOfEvent:          clientValue(r[20]),
            outcomeCurrentStatus: String(r[23] || '').trim(),
            eventDescription:     String(r[22] || '').trim(),
            area:                 String(r[6]  || '').trim(),
            source:               String(r[25] || '').trim(),
            verificationStatus:   String(r[26] || '').trim()
          };
        }
      });
    });

    var summary = {
      carProfileId:        animal.carProfileId   || cleanId,
      animalName:          animal.animalName      || 'Unknown',
      animalType:          animal.animalType      || 'Unknown',
      sex:                 animal.sex             || 'Unknown',
      age:                 animal.age             || 'Unknown',
      breedType:           animal.breedType       || '',
      area:                loc.area               || '',
      city:                loc.city               || '',
      landmark:            loc.landmark           || '',
      gpsCoordinates:      loc.gpsCoordinates     || '',
      currentStatus:       baseline.healthStatus        || 'Unknown',
      vaccinationStatus:   baseline.vaccinationStatus   || 'Unknown',
      sterilisationStatus: baseline.sterilisationStatus || 'Unknown',
      abcStatus:           baseline.abcStatus           || 'Unknown',
      abcOutcome:          baseline.abcOutcome          || '',
      identificationMarks: baseline.identificationMarks || '',
      behavior:            baseline.behavior            || '',
      photoUrl:            p.profileImageUrl || '',
      hasDocuments:        p.hasDocuments    || false,
      eventCount:          eventCount,
      latestEventType:     latestEvent ? latestEvent.eventType            : '',
      latestEventDate:     latestEvent ? latestEvent.dateOfEvent          : '',
      latestEventOutcome:  latestEvent ? latestEvent.outcomeCurrentStatus : '',
      latestEventDesc:     latestEvent ? latestEvent.eventDescription     : '',
      contributorName:     p.contributor ? (p.contributor.name || '') : '',
      profileTimestamp:    animal.timestamp || ''
    };

    return { success: true, summary: summary };

  } catch (err) {
    Logger.log('Error in apiGetProfileSummary: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * W3.6 — Admin: Get all records pending verification.
 * Returns all profiles (for admin profile tab) and all unverified events.
 *
 * @return {Object} { success, pendingProfiles: [...], pendingEvents: [...] }
 */
function apiGetPendingRecords(adminToken) {
  try {
    requireAdminAccess(adminToken);
    var animalsSheet  = getSheet(CONFIG.sheetNames.animals);
    var animalRows    = animalsSheet.getDataRange().getValues().slice(1);
    var baselineSheet = getSheet(CONFIG.sheetNames.baselineStatus);
    var baselineRows  = baselineSheet.getDataRange().getValues().slice(1);
    var mediaSheet    = getSheet(CONFIG.sheetNames.media);
    var mediaRows     = mediaSheet.getDataRange().getValues().slice(1);
    var locSheet      = getSheet(CONFIG.sheetNames.locations);
    var locRows       = locSheet.getDataRange().getValues().slice(1);

    var locationMap = {};
    locRows.forEach(function(r) {
      locationMap[String(r[0]||'').replace(/^'/,'').trim()] = String(r[4]||'').trim();
    });

    var baselineMap = {};
    baselineRows.forEach(function(r) {
      var carId = String(r[1]||'').replace(/^'/,'').trim();
      if (carId) baselineMap[carId] = { health: String(r[2]||''), vacc: String(r[3]||'') };
    });

    var photoMap = {};
    mediaRows.forEach(function(r) {
      var carId = String(r[1]||'').replace(/^'/,'').trim();
      if (carId && String(r[4]||'').toLowerCase() === 'photo' && !photoMap[carId]) {
        photoMap[carId] = getDirectDriveImageUrl(r[5], r[6]);
      }
    });

    var pendingProfiles = animalRows
      .filter(function(r) { return String(r[0]||'').trim(); })
      .map(function(r) {
        var carId = String(r[0]||'').replace(/^'/,'').trim();
        var locId = String(r[14]||'').replace(/^'/,'').trim();
        var bl    = baselineMap[carId] || {};
        return {
          carProfileId: carId,
          animalName:   String(r[1]||'').trim(),
          animalType:   String(r[2]||'').trim(),
          sex:          String(r[6]||'').trim(),
          age:          String(r[7]||'').trim(),
          area:         locationMap[locId] || '',
          healthStatus: bl.health || '',
          vaccStatus:   bl.vacc   || '',
          photoUrl:     photoMap[carId] || '',
          createdAt:    clientValue(r[15])
        };
      });

    var spreadsheet   = getSpreadsheet();
    var pendingEvents = [];
    var pendingEventIds = {};
    getAllEventSheetNames().forEach(function(sheetName) {
      var sheet = spreadsheet.getSheetByName(sheetName);
      if (!sheet || sheet.getLastRow() < 2) return;
      sheet.getDataRange().getValues().slice(1).forEach(function(r) {
        var verif = String(r[26]||'').trim().toLowerCase();
        if (!verif || verif === 'unverified' || verif === 'pending') {
          var eventId = String(r[0]||'').replace(/^'/,'').trim();
          if (!eventId || pendingEventIds[eventId]) return;
          pendingEventIds[eventId] = true;
          pendingEvents.push({
            eventId:           eventId,
            carProfileId:      String(r[1]||'').replace(/^'/,'').trim(),
            eventType:         String(r[17]||'').trim(),
            dateOfEvent:       clientValue(r[20]),
            animalType:        String(r[3]||'').trim(),
            animalName:        String(r[5]||'').trim(),
            area:              String(r[6]||'').trim(),
            source:            String(r[25]||'').trim(),
            verificationStatus:String(r[26]||'').trim(),
            timestamp:         clientValue(r[28])
          });
        }
      });
    });

    pendingEvents.sort(function(a, b) {
      var ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      var tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });

    return {
      success:         true,
      pendingProfiles: pendingProfiles,
      pendingEvents:   pendingEvents
    };

  } catch (err) {
    Logger.log('Error in apiGetPendingRecords: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * W3.6 — Admin: Approve an event record.
 * Sets Verification column to 'Verified' and logs action in AuditCorrections.
 *
 * @param  {string} eventId
 * @param  {string} adminNotes
 * @return {Object} { success, eventId, newStatus }
 */
function apiApproveRecord(eventId, adminNotes, adminToken) {
  try {
    requireAdminAccess(adminToken);
    var cleanEventId = String(eventId || '').replace(/^'/, '').trim();
    if (!cleanEventId) return { success: false, error: 'Event ID is required' };

    var eventTargets = findEventSheetRows(cleanEventId);
    if (!eventTargets.length) return { success: false, error: 'Event not found: ' + cleanEventId };

    var verCol    = 27; // 1-indexed: Verification is the 27th column
    var oldValue  = '';
    var changed   = false;
    eventTargets.forEach(function(target) {
      var verificationCell = target.sheet.getRange(target.rowNumber, verCol);
      var currentValue = verificationCell.getDisplayValue();
      if (!oldValue) oldValue = currentValue;
      if (String(currentValue || '').trim().toLowerCase() !== 'verified') changed = true;
      verificationCell.setValue('Verified');
    });

    var carId = String(eventTargets[0].sheet.getRange(eventTargets[0].rowNumber, 2).getDisplayValue() || '').replace(/^'/, '').trim();
    if (!changed) return { success: true, eventId: cleanEventId, newStatus: 'Verified' };
    var resolvedBy = 'Admin';
    try { resolvedBy = Session.getActiveUser().getEmail() || 'Admin'; } catch(e) {}

    var correctionId = generateCorrectionID();
    var corrSheet = getSheet(CONFIG.sheetNames.auditCorrections);
    appendRecordBySchema(corrSheet, CONFIG.sheetNames.auditCorrections, {
      correctionid:     correctionId,
      targettable:      'EventRecords',
      targetrecordid:   "'" + cleanEventId,
      carid:            "'" + carId,
      fieldname:        'Verification',
      oldvalue:         oldValue,
      newvalue:         'Verified',
      correctionreason: adminNotes || 'Admin approval',
      modifiedby:       resolvedBy,
      timestamp:        new Date()
    });

    return { success: true, eventId: cleanEventId, newStatus: 'Verified' };

  } catch (err) {
    Logger.log('Error in apiApproveRecord: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * W3.6 — Admin: Reject an event record.
 * Sets Verification to 'Rejected - <reason>'. Append-only; original row is preserved.
 *
 * @param  {string} eventId
 * @param  {string} reason
 * @return {Object} { success, eventId, newStatus }
 */
function apiRejectRecord(eventId, reason, adminToken) {
  try {
    requireAdminAccess(adminToken);
    var cleanEventId = String(eventId || '').replace(/^'/, '').trim();
    if (!cleanEventId) return { success: false, error: 'Event ID is required' };

    var eventTarget = findEventSheetRow(cleanEventId);
    if (!eventTarget) return { success: false, error: 'Event not found: ' + cleanEventId };

    var sheet     = eventTarget.sheet;
    var rowNumber = eventTarget.rowNumber;
    var verCol    = 27;
    var oldValue  = sheet.getRange(rowNumber, verCol).getDisplayValue();
    var newStatus = 'Rejected' + (reason ? ' - ' + String(reason).trim() : '');
    sheet.getRange(rowNumber, verCol).setValue(newStatus);

    var carId = String(sheet.getRange(rowNumber, 2).getDisplayValue() || '').replace(/^'/, '').trim();
    var resolvedBy = 'Admin';
    try { resolvedBy = Session.getActiveUser().getEmail() || 'Admin'; } catch(e) {}

    var correctionId = generateCorrectionID();
    var corrSheet = getSheet(CONFIG.sheetNames.auditCorrections);
    appendRecordBySchema(corrSheet, CONFIG.sheetNames.auditCorrections, {
      correctionid:     correctionId,
      targettable:      'EventRecords',
      targetrecordid:   "'" + cleanEventId,
      carid:            "'" + carId,
      fieldname:        'Verification',
      oldvalue:         oldValue,
      newvalue:         newStatus,
      correctionreason: reason || 'Admin rejection',
      modifiedby:       resolvedBy,
      timestamp:        new Date()
    });

    return { success: true, eventId: cleanEventId, newStatus: newStatus };

  } catch (err) {
    Logger.log('Error in apiRejectRecord: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}

/**
 * W3.6 — Admin: Get Audit Corrections log
 * Returns rows from AuditCorrections sheet sorted newest first.
 *
 * @return {Object} { success: boolean, corrections: [...] }
 */
function apiGetAuditCorrections(adminToken) {
  try {
    requireAdminAccess(adminToken);
    var sheet = getSheet(CONFIG.sheetNames.auditCorrections);
    var data = sheet.getDataRange().getValues().slice(1);
    var corrections = [];

    data.forEach(function(r) {
      if (!String(r[0] || '').trim()) return;
      corrections.push({
        correctionId:     String(r[0] || '').replace(/^'/, '').trim(),
        targetTable:      String(r[1] || '').trim(),
        targetRecordId:   String(r[2] || '').replace(/^'/, '').trim(),
        carId:            String(r[3] || '').replace(/^'/, '').trim(),
        fieldName:        String(r[4] || '').trim(),
        oldValue:         clientValue(r[5]),
        newValue:         clientValue(r[6]),
        correctionReason: String(r[7] || '').trim(),
        modifiedBy:       String(r[8] || '').trim(),
        timestamp:        clientValue(r[9])
      });
    });

    corrections.sort(function(a, b) {
      var ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      var tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      return tb - ta;
    });

    return { success: true, corrections: corrections };
  } catch (err) {
    Logger.log('Error in apiGetAuditCorrections: ' + err.toString());
    return { success: false, error: err.toString() };
  }
}
