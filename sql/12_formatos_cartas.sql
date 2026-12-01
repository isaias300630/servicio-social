-- CU08 (RF-08): Generar y expedir formatos oficiales (.docx) y subir archivos (PDF/Word)
-- por parte del Jefe de Oficina de SS o Jefe de Vinculacion para los alumnos.
-- Los archivos subidos se guardan en documentos con estatus_validacion_do = 'expedido' y ruta_archivo = 'jefe'
-- para no interferir con la bandeja de validacion ni con el avance de documentos del alumno.


-- 1. Lista alumnos con servicio social activo para expedicion de formatos o envio de archivos.
create or alter procedure sp_AlumnosParaCartas
as
begin
    set nocount on;

    select x.id_expediente,
           e.numero_control,
           e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') as alumno,
           u.correousu as correo,
           e.carrera,
           e.semestre,
           e.plan_estudios,
           p.nombre_programa,
           d.nombre_empresa_de as institucion,
           pe.nombre_periodo as periodo,
           p.horas_requeridas,
           x.horas_acumuladas
    from expedientes x
    inner join estudiantes e on e.numero_control = x.numero_control
    inner join usuarios u on u.id_usuario = e.id_usuario
    inner join programas_ss p on p.id_programa = x.id_programa
    left join dependencias d on d.id_dependencia = p.id_dependencia
    left join periodos_escolares pe on pe.id_periodo = x.id_periodo
    where x.estatus_ex = 'activo'
    order by alumno;
end
go


-- 2. Registra una expedicion de formato Word editable (.docx) en expedicion_formatos y bitacora_logs.
create or alter procedure sp_RegistrarExpedicionFormato
    @numero_control varchar(20),
    @tipo_documento_ef varchar(100),
    @id_usuario int
as
begin
    set nocount on;
    set xact_abort on;

    declare @id_coordinador int = (select top 1 id_coordinador from coordinadores where id_usuario = @id_usuario);

    begin tran;
        insert into expedicion_formatos (numero_control, id_coordinador, tipo_documento_ef, fecha_ef)
        values (@numero_control, @id_coordinador, @tipo_documento_ef, dateadd(hour, -7, getutcdate()));

        insert into bitacora_logs (id_usuario, accion, detalles)
        values (@id_usuario, 'Expedicion de formato', concat(@tipo_documento_ef, ' para ', @numero_control));
    commit tran;
end
go
