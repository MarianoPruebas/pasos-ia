// El package.json de cada extensión. Lo escribe construir.mts.
import { AGENTE } from '#agente/agente';

export const MANIFIESTO = {
  name: AGENTE.paquete,
  displayName: AGENTE.producto,
  description: `Muestra el plan de ${AGENTE.programa} como un diagrama y te deja aprobar cada paso y elegir quién lo hace: el agente, otra sesión o tú.`,
  version: AGENTE.version,
  publisher: 'local',
  private: true,
  license: 'UNLICENSED',
  engines: { vscode: '^1.94.0' },
  categories: ['Other'],
  main: './dist/extension.cjs',
  activationEvents: ['onStartupFinished'],
  capabilities: { untrustedWorkspaces: { supported: false } },
  contributes: {
    commands: [
      {
        command: `${AGENTE.prefijo}.activar`,
        title: 'Activar en este proyecto',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.abrir`,
        title: 'Abrir diagrama',
        category: AGENTE.producto,
        icon: '$(type-hierarchy)'
      },
      {
        command: `${AGENTE.prefijo}.crear`,
        title: 'Crear un plan a mano',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.desdeSpec`,
        title: 'Crear un plan desde una SPEC',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.adjuntarSpec`,
        title: 'Adjuntar una SPEC al plan actual',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.quitarSpec`,
        title: 'Quitar la SPEC del plan actual',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.archivar`,
        title: 'Archivar el plan actual',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.pausa`,
        title: 'Pausar o reanudar el control',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.desactivar`,
        title: 'Desactivar en este proyecto',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.actualizar`,
        title: 'Buscar actualizaciones',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.revisar`,
        title: 'Revisar instalación',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.verPlan`,
        title: 'Ver plan',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.retomarPlan`,
        title: 'Retomar...',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.borrarPlan`,
        title: 'Borrar...',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.exportar`,
        title: 'Exportar plan a Markdown',
        category: AGENTE.producto
      },
      {
        command: `${AGENTE.prefijo}.reglas`,
        title: 'Reglas de este proyecto',
        category: AGENTE.producto
      }
    ],
    configuration: {
      title: AGENTE.producto,
      properties: {
        [`${AGENTE.prefijo}.buscarActualizaciones`]: {
          type: 'boolean',
          default: true,
          scope: 'application',
          description: `Busca versiones nuevas de ${AGENTE.marca} en GitHub cada 6 horas. Nunca las instala sin preguntarte.`
        },
        [`${AGENTE.prefijo}.comandoComprobacion`]: {
          type: 'string',
          default: '',
          scope: 'window',
          description: 'Comando para comprobar los pasos que no tengan uno propio, por ejemplo "npm test" o "pytest". Siempre lo ves antes de aceptar el paso, y puedes cambiarlo.'
        },
        [`${AGENTE.prefijo}.minutosComprobacion`]: {
          type: 'number',
          default: 10,
          minimum: 1,
          scope: 'window',
          description: 'Minutos que puede durar la comprobación de un paso antes de cortarla.'
        },
        [`${AGENTE.prefijo}.abrirSesionAlPulsar`]: {
          type: 'boolean',
          default: true,
          scope: 'window',
          description: `Al pulsar en el diagrama un paso que está haciendo ${AGENTE.nombre}, abre también su conversación. Si lo desactivas, usa el botón "Ver la sesión" del paso.`
        },
        [`${AGENTE.prefijo}.avisos`]: {
          type: 'string',
          enum: [
            'todos',
            'importantes',
            'ninguno'
          ],
          enumDescriptions: [
            'Cuando algo te espera y cuando termina un paso o el plan',
            'Solo cuando algo te espera',
            'Sin avisos. La barra de estado sigue indicando lo que te espera'
          ],
          default: 'todos',
          scope: 'window',
          description: `Qué avisos muestra ${AGENTE.marca} cuando el diagrama no está a la vista.`
        }
      }
    },
    viewsContainers: {
      activitybar: [
        {
          id: AGENTE.prefijo,
          title: AGENTE.producto,
          icon: 'media/icono.svg'
        }
      ]
    },
    views: {
      [AGENTE.prefijo]: [
        {
          id: `${AGENTE.prefijo}.lista`,
          name: 'Plan',
          icon: 'media/icono.svg'
        },
        {
          id: `${AGENTE.prefijo}.historial`,
          name: 'Planes anteriores',
          icon: 'media/icono.svg',
          when: `${AGENTE.prefijo}.activo`,
          visibility: 'collapsed'
        }
      ]
    },
    viewsWelcome: [
      {
        view: `${AGENTE.prefijo}.lista`,
        when: 'workspaceFolderCount == 0',
        contents: `Abre la carpeta de un proyecto para usar ${AGENTE.marca}.\n[Abrir carpeta](command:vscode.openFolder)`
      },
      {
        view: `${AGENTE.prefijo}.lista`,
        when: `workspaceFolderCount != 0 && !${AGENTE.prefijo}.activo`,
        contents: `${AGENTE.marca} no está activado en este proyecto.\n[Activar en este proyecto](command:${AGENTE.prefijo}.activar)`
      },
      {
        view: `${AGENTE.prefijo}.lista`,
        when: `${AGENTE.prefijo}.activo`,
        contents: `Todavía no hay un plan. Abre una conversación nueva de ${AGENTE.programa} y pídele un desarrollo, o escribe tú los pasos.\n[Crear un plan a mano](command:${AGENTE.prefijo}.crear)\n[Crear un plan desde una SPEC](command:${AGENTE.prefijo}.desdeSpec)\n¿No aparece? [Revisar instalación](command:${AGENTE.prefijo}.revisar)`
      },
      {
        view: `${AGENTE.prefijo}.historial`,
        contents: `Aquí aparecerán los planes anteriores cuando ${AGENTE.nombre} presente uno nuevo.`
      }
    ],
    menus: {
      'explorer/context': [
        {
          command: `${AGENTE.prefijo}.desdeSpec`,
          when: `${AGENTE.prefijo}.activo && !explorerResourceIsFolder && resourceExtname =~ /^\\.(md|markdown)$/i`,
          group: '9_spec'
        }
      ],
      'view/title': [
        {
          command: `${AGENTE.prefijo}.abrir`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: 'navigation'
        },
        {
          command: `${AGENTE.prefijo}.crear`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: '0'
        },
        {
          command: `${AGENTE.prefijo}.desdeSpec`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: '0'
        },
        {
          command: `${AGENTE.prefijo}.adjuntarSpec`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: '0'
        },
        {
          command: `${AGENTE.prefijo}.quitarSpec`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo && ${AGENTE.prefijo}.conSpec`,
          group: '0'
        },
        {
          command: `${AGENTE.prefijo}.archivar`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: '0'
        },
        {
          command: `${AGENTE.prefijo}.exportar`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: '1'
        },
        {
          command: `${AGENTE.prefijo}.reglas`,
          when: `view == ${AGENTE.prefijo}.lista && ${AGENTE.prefijo}.activo`,
          group: '1'
        },
        {
          command: `${AGENTE.prefijo}.revisar`,
          when: `view == ${AGENTE.prefijo}.lista`,
          group: '2'
        }
      ],
      'view/item/context': [
        {
          command: `${AGENTE.prefijo}.retomarPlan`,
          when: `view == ${AGENTE.prefijo}.historial && viewItem == incompleto`,
          group: '1'
        },
        {
          command: `${AGENTE.prefijo}.borrarPlan`,
          when: `view == ${AGENTE.prefijo}.historial`,
          group: '2'
        },
        {
          command: `${AGENTE.prefijo}.exportar`,
          when: `view == ${AGENTE.prefijo}.historial`,
          group: '1'
        }
      ],
      commandPalette: [
        {
          command: `${AGENTE.prefijo}.verPlan`,
          when: 'false'
        },
        {
          command: `${AGENTE.prefijo}.retomarPlan`,
          when: 'false'
        },
        {
          command: `${AGENTE.prefijo}.borrarPlan`,
          when: 'false'
        }
      ]
    }
  },
};
