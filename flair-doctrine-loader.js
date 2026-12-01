(function () {
  'use strict';

  const DOCTRINE_URL = './FLAIR-DOCTRINE.json';
  const VERSION_REQUISE = 'V2026.2';
  const BLOCS_REQUIS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];

  function texte(value) {
    return String(value ?? '').trim();
  }

  function normaliser(value) {
    return texte(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function lireChemin(obj, chemin) {
    return chemin.split('.').reduce((acc, key) => acc && acc[key], obj);
  }

  function extrairePipeline(doctrine = {}) {
    const candidats = [
      lireChemin(doctrine, 'blocs.D.ordre'),
      lireChemin(doctrine, 'bloc_D.pipeline_ordre_obligatoire'),
      lireChemin(doctrine, 'bloc_D.ordre'),
      lireChemin(doctrine, 'pipeline.ordre'),
      lireChemin(doctrine, 'pipeline_ordre_obligatoire')
    ];
    return candidats.find(Array.isArray) || [];
  }

  function pipelineComplet(pipeline = []) {
    if (!Array.isArray(pipeline) || pipeline.length !== 12) return false;
    const numeros = pipeline.map((etape, index) => {
      const valeur = typeof etape === 'string'
        ? etape
        : (etape?.id || etape?.code || etape?.etape || etape?.nom || '');
      const match = texte(valeur).match(/\bD\s*([1-9]|1[0-2])\b/i);
      return match ? Number(match[1]) : index + 1;
    });
    return numeros.every((numero, index) => numero === index + 1);
  }

  function extraireAutoriteScoring(doctrine = {}) {
    return {
      autorite: lireChemin(doctrine, 'regles_machine.scoring.autorite_unique')
        || lireChemin(doctrine, 'blocs.E.articles.E9.autorite_scoring')
        || '',
      collecteIgnoree: lireChemin(doctrine, 'regles_machine.scoring.score_collecte_ignore') === true
        || lireChemin(doctrine, 'blocs.E.articles.E9.score_collecte_ignore') === true,
      sourceIgnoree: lireChemin(doctrine, 'regles_machine.scoring.score_source_ignore') === true
        || lireChemin(doctrine, 'blocs.E.articles.E9.score_collecte_ignore') === true
    };
  }

  function validerStructure(doctrine) {
    const erreurs = [];
    if (!doctrine || typeof doctrine !== 'object') erreurs.push('Document JSON vide ou invalide.');

    const version = lireChemin(doctrine, 'meta.version');
    const statut = lireChemin(doctrine, 'meta.statut');
    const blocs = lireChemin(doctrine, 'validation.blocs_valides');
    const validationComplete = lireChemin(doctrine, 'validation.validation_complete');
    const pipeline = extrairePipeline(doctrine);
    const autoriteScoring = extraireAutoriteScoring(doctrine);

    if (version !== VERSION_REQUISE) erreurs.push(`Version attendue ${VERSION_REQUISE}, version reçue ${version || 'absente'}.`);
    if (statut !== 'OFFICIELLE') erreurs.push('Le statut de la doctrine doit être OFFICIELLE.');
    if (validationComplete !== true) erreurs.push('La validation complète de la doctrine n’est pas confirmée.');
    if (!Array.isArray(blocs) || BLOCS_REQUIS.some(bloc => !blocs.includes(bloc))) {
      erreurs.push('Les blocs A à I ne sont pas tous déclarés comme validés.');
    }
    if (!pipelineComplet(pipeline)) {
      erreurs.push('Le pipeline doctrinal D1 à D12 est absent ou incomplet.');
    }
    if (autoriteScoring.autorite !== 'moteur_flair' || !autoriteScoring.collecteIgnoree || !autoriteScoring.sourceIgnoree) {
      erreurs.push('La doctrine doit désigner le moteur FLAIR comme autorité unique de scoring et imposer l’ignorance des scores de collecte ou de source.');
    }

    return { valide: erreurs.length === 0, erreurs, pipeline, autoriteScoring };
  }

  const MILLISECONDES_PAR_JOUR = 86400000;
  const AGE_MAX_SIGNAL = 180;
  const AGE_MAX_SANS_INDICE_PROJET = 120;

  function lireDateDoctrinale(valeur, maintenant, jourActuel) {
    const brut = texte(valeur);
    const iso = brut.match(/^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}.*)?$/);
    const fr = brut.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
    const dateCivile = iso?.[1] || (fr && [fr[3], fr[2].padStart(2, '0'), fr[1].padStart(2, '0')].join('-'));
    if (!dateCivile) return null;

    const jour = Date.parse(dateCivile);
    if (!Number.isFinite(jour) || new Date(jour).toISOString().slice(0, 10) !== dateCivile) return null;
    const instant = iso && brut.length > 10 ? Date.parse(brut) : jour;
    if (!Number.isFinite(instant) || (iso && brut.length > 10 && instant > maintenant.getTime())) return null;

    const ageJours = (jourActuel - jour) / MILLISECONDES_PAR_JOUR;
    return ageJours >= 0 ? { date: new Date(instant), ageJours } : null;
  }

  function evaluerFraicheur(signal = {}, source = '') {
    const corpus = normaliser([
      signal.titre,
      signal.resume,
      signal.resume_brut,
      signal.description,
      signal.texte_original,
      signal.raison_score,
      signal.action_recommandee,
      signal.angle_commercial,
      signal.timing_commercial,
      signal.projet_label,
      signal.type_signal,
      source
    ].filter(Boolean).join(' '));

    const fermeture = [
      'projet acheve', 'travaux acheves', 'mise en service en 2024', 'mise en service en 2025',
      'inaugure en 2024', 'inaugure en 2025', 'a ete inaugure', 'est desormais operationnel',
      'chantier termine', 'projet termine', 'ligne deja en service'
    ].some(indice => corpus.includes(indice));

    const ouverture = [
      'en cours', 'sera mise en service', 'mise en service prevue', 'travaux prevus',
      'construction', 'extension', 'nouvelle ligne', 'deuxieme tranche', 'appel d offres',
      'consultation', 'recherche de fournisseurs', 'recrutement', 'programme pluriannuel',
      'nouveau site', 'nouvelle usine', 'modernisation', 'investit', 'investissement',
      'augmentation de capacite', 'montee en capacite', 'livraison prevue', 'livraison attendue',
      'd ici 2026', 'd ici 2027', 'd ici 2028', 'en 2026', 'en 2027', 'en 2028', 'a venir', 'prochainement'
    ].some(indice => corpus.includes(indice));

    const maintenant = new Date();
    const jourActuel = Date.UTC(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate());
    const dateSignal = lireDateDoctrinale(signal.date_signal, maintenant, jourActuel);
    const datePublication = lireDateDoctrinale(signal.date_publication, maintenant, jourActuel)
      || lireDateDoctrinale(signal.published_at, maintenant, jourActuel);
    const dateReference = dateSignal || datePublication;
    const ageJours = dateReference?.ageJours ?? null;

    // Une phase distincte doit être annoncée ou engagée dans la preuve source,
    // avec une publication datée. Les mots génériques du projet ne suffisent pas.
    const preuveSource = normaliser(source || signal.texte_original || signal.resume_brut || signal.description)
      .replace(/[’']/g, ' ');
    const phaseDocumentee = /\b(?:annonce|annoncee|lance|lancee|engage|engagee|demarre|demarree|lancement|demarrage)\s+(?:(?:de|d|du|la|le|une|un|sa|son)\s+){0,3}(?:nouvelle phase|(?:deuxieme|seconde|troisieme|nouvelle) tranche)\b|\b(?:nouvelle phase|(?:deuxieme|seconde|troisieme|nouvelle) tranche)\s+(?:(?:a ete|est|vient d etre)\s+)?(?:annoncee|lancee|engagee|demarree)\b/.test(preuveSource);
    const publicationRecente = datePublication && datePublication.ageJours <= AGE_MAX_SIGNAL;
    const nouvellePhase = phaseDocumentee && publicationRecente;

    let statut = 'fenetre_non_demontrée';
    let conforme = false;
    let raison = 'Aucune preuve suffisante ne démontre une fenêtre commerciale encore ouverte.';

    if (nouvellePhase) {
      statut = 'fenetre_ouverte';
      conforme = true;
      raison = 'Une publication récente documente l’annonce ou le lancement d’une nouvelle phase.';
    } else if (fermeture) {
      statut = 'fenetre_fermee';
      raison = 'Le texte indique que le projet est terminé ou déjà mis en service, sans nouvelle phase datée et documentée.';
    } else if (ageJours === null) {
      raison = 'Aucune date de signal ou de publication valide et non future ne permet d’établir la fraîcheur.';
    } else if (ageJours > AGE_MAX_SIGNAL) {
      raison = 'Le signal dépasse 180 jours sans nouvelle phase documentée par une publication récente.';
    } else if (ouverture) {
      statut = 'fenetre_ouverte';
      conforme = true;
      raison = 'Le signal est daté et le texte indique une activité future ou en cours.';
    } else if (ageJours <= AGE_MAX_SANS_INDICE_PROJET) {
      statut = 'fenetre_ouverte_sous_reserve';
      conforme = true;
      raison = 'Le signal est récent, mais la fenêtre commerciale doit être confirmée par une preuve projet complémentaire.';
    }

    return {
      statut,
      conforme,
      raison,
      date_verification: maintenant.toISOString(),
      date_reference: dateReference?.date.toISOString() ?? null,
      age_jours: ageJours
    };
  }

  function verifierAvantScoring(signal = {}, source = '') {
    const nonConformites = [];
    const entreprise = texte(signal.entreprise_nom || signal.entreprise);
    const titre = texte(signal.titre);
    const sourceTexte = texte(source || signal.resume_brut || signal.description || signal.texte_original);
    const fraicheur = evaluerFraicheur(signal, sourceTexte);

    if (!entreprise) nonConformites.push({ code: 'ENTREPRISE_ABSENTE', criticite: 'majeure', message: 'Entreprise ou site industriel non identifié.' });
    if (!titre) nonConformites.push({ code: 'TITRE_ABSENT', criticite: 'majeure', message: 'Projet ou signal non identifié.' });
    if (!sourceTexte && !signal.source_url && !signal.url_source && !signal.lien_source) nonConformites.push({ code: 'PREUVE_ABSENTE', criticite: 'majeure', message: 'Aucune preuve ou source exploitable n’est disponible.' });
    if (!fraicheur.conforme) nonConformites.push({ code: 'FRAICHEUR_NON_CONFORME', criticite: 'critique', message: fraicheur.raison });

    return {
      conforme: nonConformites.length === 0,
      fraicheur,
      non_conformites: nonConformites,
      doctrine_version: VERSION_REQUISE
    };
  }

  function certifierSignal(signal = {}, source = '', options = {}) {
    const controle = verifierAvantScoring(signal, source);
    const maintenant = new Date().toISOString();
    const certification = {
      doctrine_version: VERSION_REQUISE,
      doctrine_conformite: controle.conforme ? 'conforme' : 'non_conforme',
      doctrine_certification_statut: controle.conforme ? 'certifie' : 'refuse',
      doctrine_date_certification: maintenant,
      doctrine_non_conformites: controle.non_conformites,
      fraicheur_statut: controle.fraicheur.statut,
      fraicheur_date_verification: controle.fraicheur.date_verification,
      fraicheur_raison: controle.fraicheur.raison,
      origine_controle: options.origine || 'application'
    };

    return {
      conforme: controle.conforme,
      signal: { ...signal, ...certification },
      certification
    };
  }

  function messageBlocage(resultat) {
    const details = (resultat?.non_conformites || resultat?.certification?.doctrine_non_conformites || [])
      .map(item => `• ${item.message}`)
      .join('\n');
    return `Signal non conforme à la Doctrine ${VERSION_REQUISE}.\n${details || 'Contrôle doctrinal incomplet.'}`;
  }

  async function chargerDoctrine() {
    const response = await fetch(DOCTRINE_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Doctrine introuvable (${response.status}).`);
    const doctrine = await response.json();
    const controle = validerStructure(doctrine);
    if (!controle.valide) throw new Error(controle.erreurs.join(' '));

    window.FLAIR_DOCTRINE = Object.freeze(doctrine);
    window.FLAIR_DOCTRINE_STATUS = Object.freeze({
      chargee: true,
      valide: true,
      version: VERSION_REQUISE,
      date_chargement: new Date().toISOString()
    });
    document.documentElement.dataset.flairDoctrine = VERSION_REQUISE;
    return doctrine;
  }

  window.FLAIR_DOCTRINE_API = Object.freeze({
    VERSION_REQUISE,
    validerStructure,
    extrairePipeline,
    extraireAutoriteScoring,
    evaluerFraicheur,
    verifierAvantScoring,
    certifierSignal,
    messageBlocage
  });

  window.FLAIR_DOCTRINE_READY = chargerDoctrine().catch(error => {
    console.error('FLAIR — Doctrine non chargée :', error);
    window.FLAIR_DOCTRINE = null;
    window.FLAIR_DOCTRINE_STATUS = Object.freeze({
      chargee: false,
      valide: false,
      version: null,
      erreur: error?.message || String(error)
    });
    throw error;
  });
})();
