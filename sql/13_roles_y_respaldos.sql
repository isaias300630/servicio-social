-- CU14 (RF-14): Administrar roles, estado de cuentas de usuario y bitacora de respaldos (Administrador).
-- Correr despues de 01 a 12. Se puede volver a correr completo.


-- 1. Lista todos los usuarios con su rol, estatus (Activo/Inactivo) y datos basicos.
create or alter procedure sp_ListarUsuariosAdmin
as
begin
    set nocount on;

    select u.id_usuario,
           u.correousu as correo,
           u.id_rol,
           r.nombre_rol as rol,
           u.activo_usu as activo,
           u.fecha_registro_usu as fecha_registro,
           e.numero_control,
           coalesce(
               e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, ''),
               c.nombreco + ' ' + c.apellido_paterno_co + isnull(' ' + c.apellido_materno_co, ''),
               j.nombreje + ' ' + j.apellido_paterno_je + isnull(' ' + j.apellido_materno_je, ''),
               ad.nombre_ad + isnull(' ' + ad.apellido_paterno_ad, ''),
               u.correousu
           ) as nombre_completo
    from usuarios u
    inner join catalogo_roles r on r.id_rol = u.id_rol
    left join estudiantes e on e.id_usuario = u.id_usuario
    left join coordinadores c on c.id_usuario = u.id_usuario
    left join jefes_vinculacion j on j.id_usuario = u.id_usuario
    left join administradores ad on ad.id_usuario = u.id_usuario
    order by u.activo_usu desc, r.id_rol, nombre_completo;
end
go


-- 2. Actualiza el rol y/o el estado (Activo/Inactivo) de un usuario y lo registra en la bitacora.
create or alter procedure sp_ActualizarRolEstadoUsuario
    @id_usuario int,
    @id_rol int,
    @activo bit,
    @id_admin int
as
begin
    set nocount on;
    set xact_abort on;

    if @id_usuario = @id_admin and @activo = 0
        throw 50400, N'No puedes desactivar tu propia cuenta de Administrador', 1;

    declare @correo varchar(100), @rol_anterior varchar(50), @activo_anterior bit;
    select @correo = u.correousu, @rol_anterior = r.nombre_rol, @activo_anterior = u.activo_usu
    from usuarios u
    inner join catalogo_roles r on r.id_rol = u.id_rol
    where u.id_usuario = @id_usuario;

    if @correo is null
        throw 50404, N'Usuario no encontrado', 1;

    declare @rol_nuevo varchar(50) = (select nombre_rol from catalogo_roles where id_rol = @id_rol);
    if @rol_nuevo is null
        throw 50400, N'El rol seleccionado no es válido', 1;

    if @id_usuario = @id_admin and @rol_nuevo <> 'Administrador'
        throw 50400, N'No puedes quitarte el rol de Administrador a tu propia cuenta', 1;

    if @rol_nuevo = 'Alumno' and not exists (select 1 from estudiantes where id_usuario = @id_usuario)
        throw 50400, N'No se puede asignar el rol Alumno a una cuenta sin número de control registrado', 1;

    begin try
        begin tran;

            update usuarios
            set id_rol = @id_rol,
                activo_usu = @activo
            where id_usuario = @id_usuario;

            -- Asegura que exista fila en la tabla de perfil del nuevo rol de personal.
            declare @nom varchar(100) = coalesce(
                (select top 1 nombrees from estudiantes where id_usuario = @id_usuario),
                (select top 1 nombreco from coordinadores where id_usuario = @id_usuario),
                (select top 1 nombreje from jefes_vinculacion where id_usuario = @id_usuario),
                (select top 1 nombre_ad from administradores where id_usuario = @id_usuario),
                'Usuario'
            );
            declare @pat varchar(100) = coalesce(
                (select top 1 apellido_paterno_es from estudiantes where id_usuario = @id_usuario),
                (select top 1 apellido_paterno_co from coordinadores where id_usuario = @id_usuario),
                (select top 1 apellido_paterno_je from jefes_vinculacion where id_usuario = @id_usuario),
                (select top 1 apellido_paterno_ad from administradores where id_usuario = @id_usuario),
                ''
            );

            if @rol_nuevo = 'Jefe de Oficina de SS' and not exists (select 1 from coordinadores where id_usuario = @id_usuario)
                insert into coordinadores (id_usuario, nombreco, apellido_paterno_co, departamento_co)
                values (@id_usuario, @nom, @pat, 'Oficina de Servicio Social');

            if @rol_nuevo = 'Jefe de Vinculacion' and not exists (select 1 from jefes_vinculacion where id_usuario = @id_usuario)
                insert into jefes_vinculacion (id_usuario, nombreje, apellido_paterno_je, departamento_je)
                values (@id_usuario, @nom, @pat, 'Gestión Tecnológica y Vinculación');

            if @rol_nuevo = 'Administrador' and not exists (select 1 from administradores where id_usuario = @id_usuario)
                insert into administradores (id_usuario, nombre_ad, apellido_paterno_ad, nivel_acceso_ad)
                values (@id_usuario, @nom, @pat, 'Total');

            insert into bitacora_logs (id_usuario, accion, detalles)
            values (
                @id_admin,
                'Cambio de rol o estado de cuenta',
                concat(@correo, ': rol ', @rol_anterior, ' -> ', @rol_nuevo,
                       ', estado ', case when @activo_anterior = 1 then 'Activo' else 'Inactivo' end,
                       ' -> ', case when @activo = 1 then 'Activo' else 'Inactivo' end)
            );

        commit tran;
    end try
    begin catch
        if @@trancount > 0 rollback tran;
        throw;
    end catch
end
go
